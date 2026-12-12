// The voter enrolls and restarts in separate CLI processes. Only the independent
// checkpoint survives restoration of the pre-restart voter and unlock folders.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { readDevice, readSigningCheckpoint } from "../remote/format2/device-vault.ts";
import { freshTestProposal, prepareTestRoll, type TestRoll } from "../remote/format2/enrollment.ts";
import type { Recording } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { listenHolder } from "../scripts/dev/holder-channel.ts";
import { holderIdentities, writeHolderIdentity } from "../scripts/dev/holder-identities.ts";
import { deliverAssignment, receiveEnrollment } from "../scripts/dev/holder-offer.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { checkGuardedFork } from "./guarded-fork.ts";
import { item } from "./helpers.ts";

const root = mkdtempSync(join(tmpdir(), "sv-guarded-journey-"));
const folder = join(root, "voter"),
  unlock = join(root, "unlock"),
  checkpoint = join(root, "checkpoint");
const assignment = join(folder, "assignment.json");
const countFile = join(root, "ballot-signs");

// Count requests reaching the real isolated signer. Never examine the signing
// statement or reply. A successful ballot below also checks that this probe ran.
const probe =
  "data:text/javascript," +
  encodeURIComponent(`
  import {subscribe} from "node:diagnostics_channel";
  import {appendFileSync} from "node:fs";
  subscribe("child_process", ({process: child}) => child.once("spawn", () => {
    const send = child.send;
    if (!send) return;
    child.send = function(message, ...rest) {
      if (Array.isArray(message) && message[1] === "sign") appendFileSync(process.env.SV_TEST_SIGN_COUNT,"1");
      return send.call(this, message, ...rest);
    };
  }));
`);

function terminal(script: string, args: string[]) {
  const child = spawn(
    process.execPath,
    [
      "--disable-warning=ExperimentalWarning",
      "--import",
      probe,
      join(import.meta.dirname, "../scripts/dev", script),
      ...args,
    ],
    {
      cwd: root,
      timeout: 90_000,
      killSignal: "SIGKILL",
      env: { ...process.env, SV_TEST_SIGN_COUNT: countFile },
    },
  );
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  async function read(label: string) {
    const line = await lines.next();
    assert(!line.done, script + " ended before " + label);
    return line.value;
  }
  return {
    send(value: string) {
      child.stdin.write(value + "\n");
    },
    async prompt(label: string, answer?: string) {
      assert((await read(label)) === label, "unexpected prompt, expected " + label);
      if (answer !== undefined) child.stdin.write(answer + "\n");
    },
    async field(label: string, width: number) {
      const line = await read(label),
        value = line.slice(label.length + 1);
      assert(
        line.startsWith(label + " ") && value.length === width && /^[0-9a-f]+$/.test(value),
        label,
      );
      return value;
    },
    async choose() {
      for (let i = 0; i < 60; i++) {
        if ((await read("Choose yes, no or skip")) === "Choose yes, no or skip") {
          child.stdin.write("no\n");
          return;
        }
      }
      assert.fail("ballot menu missing");
    },
    async finished(status: number, refusal?: RegExp) {
      assert.equal(await done, status, script + " exit status");
      assert((await lines.next()).done, "unexpected additional terminal output");
      if (status === 0) assert(stderr === "", "unexpected terminal error");
      else {
        assert(refusal);
        assert.match(stderr, refusal);
      }
    },
    async close() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await done;
    },
  };
}
type Terminal = ReturnType<typeof terminal>;

async function resume(
  t: Terminal,
  path: string,
  code: string,
  unlockPath: string,
  reviewer: string,
  authorization?: string,
) {
  await t.prompt("Private assignment file", path);
  await t.prompt("Assignment code", code);
  await t.prompt("Unlock folder", unlockPath);
  await t.prompt("Checkpoint folder", checkpoint);
  if (authorization !== undefined) {
    await t.prompt("Restart reviewer key", reviewer);
    await t.prompt("Restart approval", authorization);
  }
}

async function restored(
  label: string,
  oldVoter: string,
  oldUnlock: string,
  code: string,
  reviewer: string,
  authorization: string,
) {
  const copy = join(root, label + "-voter"),
    key = join(root, label + "-unlock");
  cpSync(oldVoter, copy, { recursive: true });
  cpSync(oldUnlock, key, { recursive: true });
  // Confirm that these really are the *unused* local device and grant.
  assert(readDevice(copy, key).length > 0);
  for (const guarded of [true, false]) {
    const flags = ["--resume", guarded ? "--guarded" : "--checkpoint", copy];
    const blocked = terminal("voter-device.ts", flags);
    try {
      await resume(
        blocked,
        join(copy, "assignment.json"),
        code,
        key,
        reviewer,
        guarded ? authorization : undefined,
      );
      await blocked.finished(
        1,
        guarded ? /^Could not authorize a restart\./ : /^Could not open the signing key\./,
      );
    } finally {
      await blocked.close();
    }
  }
}

async function castAndReplay(
  election: PublicElection,
  roll: TestRoll,
  code: string,
  reviewer: string,
  authorization: string,
) {
  const oldVoter = join(root, "saved-voter"),
    oldUnlock = join(root, "saved-unlock");
  cpSync(folder, oldVoter, { recursive: true });
  cpSync(unlock, oldUnlock, { recursive: true });
  const store = await openRecordingStore(
    join(root, "store.sqlite"),
    election.pins,
    election.history,
  );
  try {
    const before = await store.head();
    const { voter } = electionService(store, async (text) => election.operators.witness(text));
    const submissions: { recorded: Recording; submission: Buffer }[] = [];
    let disconnect: (() => void) | undefined;
    let calls = 0;
    const site = await startVoterServer({
      pins: election.pins,
      voter: {
        head: voter.head,
        async cast(head, bytes) {
          const recorded = await voter.cast(head, bytes);
          submissions.push({ recorded, submission: Buffer.from(bytes) });
          assert(disconnect, "must lose the real cast response after committing");
          disconnect();
          return recorded;
        },
      },
    });
    site.server.on("request", (req, res) => {
      calls++;
      if (req.url === "/api/cast") disconnect = () => res.destroy();
    });
    try {
      const voterCli = terminal("voter-device.ts", ["--resume", "--guarded", folder]);
      try {
        await resume(voterCli, assignment, code, unlock, reviewer, authorization);
        // The checkpoint can still authorize one ballot signature, but the
        // independent grant to restart this device has already been consumed.
        await voterCli.prompt("Voter site");
        assert.equal(readSigningCheckpoint(checkpoint).length, 32);
        await restored("before-cast", oldVoter, oldUnlock, code, reviewer, authorization);
        assert.equal(readFileSync(countFile).length, 0);
        assert.equal(calls, 0);
        voterCli.send(site.origin);
        await voterCli.choose();
        await voterCli.prompt('Your choice "No"');
        await voterCli.prompt("Type cast to approve", "cast");
        await voterCli.prompt("Your saved ballot is still unconfirmed.");
        await voterCli.prompt(
          "Check the history, retry the exact saved ballot, or stop and keep the private folder for recovery.",
        );
        await voterCli.prompt("Choose check, retry or stop", "stop");
        await voterCli.prompt("Stopped. Keep the private folder if a ballot is still unconfirmed.");
        await voterCli.finished(0);
      } finally {
        await voterCli.close();
      }
      assert.equal(submissions.length, 1);
      assert.equal(readFileSync(countFile, "utf8"), "1");
      const { submission, recorded } = item(submissions, 0);
      assert.equal(recorded.position, before.size);
      assert.equal(recorded.revision, 1);
      assert((await store.head()).history.equals(recorded.history));
      async function confirmPacket() {
        const file = new File([Uint8Array.from(readFileSync(assignment))], "assignment.json");
        const { retry } = await openHolderAssignment(file, code, folder, false);
        try {
          const saved = await retry.read();
          assert(saved && submission.equals(saved.submission));
          assert.equal(Buffer.from(saved.tracker).toString("hex"), recorded.tracker);
          assert.deepEqual(saved.head, { size: before.size, root: before.root });
          assert(!existsSync(join(folder, "receipt.json")));
        } finally {
          retry.close();
        }
      }
      await confirmPacket();
      await checkGuardedFork({
        root,
        folder,
        assignment,
        code,
        election,
        roll,
        recorded,
        submission,
      });
      const beforeReplay = calls;
      await restored("after-recovery", oldVoter, oldUnlock, code, reviewer, authorization);
      assert.equal(calls, beforeReplay);
      assert.equal(submissions.length, 1);
      assert.equal(readFileSync(countFile, "utf8"), "1");
      await confirmPacket();
    } finally {
      await site.close();
    }
  } finally {
    store.close();
  }
}

async function run() {
  for (const path of [folder, unlock, checkpoint]) mkdirSync(path, { mode: 0o700 });
  writeFileSync(countFile, "", { mode: 0o600 });
  const peers = holderIdentities(),
    identity = join(root, "identity");
  writeHolderIdentity(identity, peers.voter);
  const listener = await listenHolder(peers.authority, AbortSignal.timeout(90_000));
  const approvalCli = terminal("approve-restart.ts", []);
  const holder = terminal("voter-device.ts", ["--paired", "--keep", "--guarded", folder]);
  try {
    const reviewer = await approvalCli.field("Restart reviewer key", 64);
    await holder.prompt(
      "Keep this terminal open while the organizer enrolls your device. Type quit to stop.",
    );
    await holder.prompt("Enrollment identity folder", identity);
    await holder.prompt("Enrollment port", String(listener.port));
    const channel = await listener.accept();
    const authorities = createTestAuthorities();
    const external = await receiveEnrollment(channel);
    const pending = await prepareTestRoll(freshTestProposal(), authorities, external);
    try {
      const ready = pending.enroll(pending.scope, () => true);
      void ready.catch(() => {});
      await holder.prompt("Compare these values with the election organizer before enrolling.");
      await holder.prompt("Approved definition " + pending.scope.definition);
      await holder.prompt("Approved roll " + pending.scope.roll);
      await holder.prompt("Approved election code " + pending.scope.code);
      await holder.field("Enrollment digest", 64);
      await holder.prompt("Type enroll to approve", "enroll");
      const roll = await ready;
      try {
        const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
        await roll.bind(election.pins.election);
        const offered = deliverAssignment(channel, election);
        void offered.catch(() => {});
        await holder.prompt("Confirm the handle and assignment code before binding this key.");
        await holder.prompt("Voter handle " + election.second.handle.toString("hex"));
        const code = await holder.field("Assignment code", 64);
        await holder.prompt("Type bind to approve", "bind");
        await holder.prompt("Private assignment file " + assignment);
        assert.equal(hash("sha256", readFileSync(assignment)), code);
        await holder.prompt("Keep this assignment code separately: " + code);
        await offered;
        await holder.prompt("Unlock folder", unlock);
        await holder.prompt("Checkpoint folder", checkpoint);
        await holder.prompt("Restart reviewer key", reviewer);
        const request = await holder.field("Restart request", 64);
        await holder.prompt(
          "Signing key saved. Use --resume --guarded before signing or --recover after a submission.",
        );
        await holder.prompt("Voter site", "quit");
        await holder.finished(0);
        const independentlyRead = readSigningCheckpoint(checkpoint).toString("hex");
        assert.equal(request, independentlyRead);
        await approvalCli.prompt("Restart request", independentlyRead);
        await approvalCli.prompt("Restart request " + request);
        await approvalCli.prompt("Type approve to authorize one restart", "approve");
        const authorization = await approvalCli.field("Restart approval", 128);
        await approvalCli.finished(0);
        await castAndReplay(election, roll, code, reviewer, authorization);
      } finally {
        await roll.close();
      }
    } finally {
      await pending.close();
    }
  } finally {
    listener.close();
    await holder.close();
    await approvalCli.close();
  }
}

try {
  await run();
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "One guarded restart signed one admitted ballot. Recovery kept both witnessed histories and the exact signed packet. Restored local stores could neither reuse the approval nor bypass it.",
);
