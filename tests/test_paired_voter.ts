// Run the actual second-voter terminal through authenticated enrollment and assignment.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { listenHolder, type HolderIdentity } from "../scripts/dev/holder-channel.ts";
import { receiveEnrollment, deliverAssignment } from "../scripts/dev/holder-offer.ts";
import { readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { holderIdentities, writeHolderIdentity } from "../scripts/dev/holder-identities.ts";

const cli = fileURLToPath(new URL("../scripts/dev/voter-device.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "safevote-paired-cli-"));

function terminal(folder: string) {
  const child = spawn(process.execPath, [cli, "--paired", folder], {
    timeout: 60000,
    killSignal: "SIGKILL",
  });
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  async function read() {
    const line = await lines.next();
    assert(!line.done, stderr || "terminal closed before prompt");
    return line.value;
  }
  return {
    done,
    read,
    lines,
    get stderr() {
      return stderr;
    },
    async prompt(expected: string, answer?: string) {
      assert.equal(await read(), expected);
      if (answer !== undefined) child.stdin.write(answer + "\n");
    },
    async close() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await done;
    },
  };
}

function identity(name: string, keys: HolderIdentity) {
  const folder = join(root, name);
  writeHolderIdentity(folder, keys);
  return folder;
}

async function paired(
  authority: HolderIdentity,
  id: string,
  scenario: "voter" | "wrong-peer" | "occupied",
) {
  const folder = join(root, scenario);
  mkdirSync(folder, { mode: 0o700 });
  const listener = await listenHolder(authority, AbortSignal.timeout(60_000));
  const voter = terminal(folder);
  try {
    await voter.prompt(
      "Keep this terminal open while the organizer enrolls your device. Type quit to stop.",
    );
    await voter.prompt("Enrollment identity folder", id);
    await voter.prompt("Enrollment port", String(listener.port));
    if (scenario === "wrong-peer") {
      await assert.rejects(listener.accept());
      assert.equal(await voter.done, 1);
      assert((await voter.lines.next()).done);
      assert.deepEqual(readdirSync(folder), []);
      return;
    }
    const channel = await listener.accept();
    try {
      const external = await receiveEnrollment(channel);
      const enrollmentDigest = Promise.withResolvers<string>();
      const authorities = createTestAuthorities();
      const pending = await prepareTestRoll(freshTestProposal(), authorities, {
        publicKey: external.publicKey,
        enroll(scope, message, challenge, keys) {
          enrollmentDigest.resolve(hash("sha256", message));
          return external.enroll(scope, message, challenge, keys);
        },
      });
      try {
        const approval = pending.enroll(pending.scope, () => true);
        void approval.catch(() => {}); // The terminal assertions may interrupt the round.
        await voter.prompt("Compare these values with the election organizer before enrolling.");
        await voter.prompt("Approved definition " + pending.scope.definition);
        await voter.prompt("Approved roll " + pending.scope.roll);
        await voter.prompt("Approved election code " + pending.scope.code);
        await voter.prompt("Enrollment digest " + (await enrollmentDigest.promise));
        await voter.prompt("Type enroll to approve", "enroll");
        const roll = await approval;
        try {
          const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
          await roll.bind(election.pins.election);
          const delivered = deliverAssignment(channel, election);
          void delivered.catch(() => {});
          await voter.prompt("Confirm the handle and assignment code before binding this key.");
          await voter.prompt("Voter handle " + election.second.handle.toString("hex"));
          const assignmentLine = await voter.read();
          const match = /^Assignment code ([0-9a-f]{64})$/.exec(assignmentLine);
          assert(match?.[1], assignmentLine);
          const code = match[1];
          const path = join(folder, "assignment.json");
          assert.deepEqual(readdirSync(folder), []);
          if (scenario === "occupied") {
            const sentinel = Buffer.from("pre-existing assignment must remain intact");
            writeFileSync(path, sentinel, { flag: "wx", mode: 0o600 });
            await voter.prompt("Type bind to approve", "bind");
            await assert.rejects(delivered, { message: "Holder channel closed" });
            assert.equal(await voter.done, 1);
            assert((await voter.lines.next()).done);
            assert.deepEqual(readFileSync(path), sentinel);
            assert.deepEqual(readdirSync(folder), ["assignment.json"]);
            return;
          }
          await voter.prompt("Type bind to approve", "bind");
          await voter.prompt("Private assignment file " + path);
          await voter.prompt("Keep this assignment code separately: " + code);
          await delivered;
          const saved = readFileSync(path);
          assert.equal(hash("sha256", saved), code);
          assert.equal(statSync(path).mode & 0o777, 0o600);
          assert.deepEqual(readdirSync(folder), ["assignment.json"]);
          const { pins, input } = await readOriginalAssignmentInput(
            new File([Uint8Array.from(saved)], "assignment.json"),
            code,
          );
          assert.deepEqual(pins, election.pins);
          assert.deepEqual(Buffer.from(input.handle), election.second.handle);
          assert.deepEqual(Buffer.from(input.credential), election.second.credential);
          assert.deepEqual(Buffer.from(input.evidence), election.history);
          await voter.prompt("Voter site", "quit");
          assert.equal(await voter.done, 0);
          assert((await voter.lines.next()).done);
          assert.equal(voter.stderr, "");
        } finally {
          await roll.close();
        }
      } finally {
        channel.close();
        await pending.close();
      }
    } finally {
      channel.close();
    }
  } finally {
    listener.close();
    await voter.close();
  }
}

try {
  const keys = holderIdentities();
  for (const mode of ["--resume", "--recover"]) {
    const folder = join(root, "never-created");
    const child = spawnSync(process.execPath, [cli, "--paired", mode, folder], {
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(child.status, 2);
    assert.equal(child.stdout, "");
    assert.match(child.stderr, /usage/i);
    assert(!existsSync(folder));
  }
  await paired(
    keys.authority,
    identity("wrong-trust", { ...keys.voter, peer: holderIdentities().authority.cert }),
    "wrong-peer",
  );
  const holder = identity("voter-identity", keys.voter);
  await paired(keys.authority, holder, "voter");
  await paired(keys.authority, holder, "occupied");
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Paired voter acknowledged the saved assignment and refused delivery when its destination was occupied.",
);
