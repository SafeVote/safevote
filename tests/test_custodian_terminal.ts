// Two terminal processes compare a real witnessed fork while the signing device is absent.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { verifyHead } from "../remote/format2/recording.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderIdentities, writeHolderIdentity } from "../scripts/dev/holder-identities.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { freshHistory } from "./fresh-recording.ts";
import { item } from "./helpers.ts";
import { observerFixture } from "./observer-fixture.ts";
import { pendingFixture } from "./pending-fixture.ts";
import { decode } from "./reference/cbor.ts";

const guardModule = new URL("./guard-keyless.ts", import.meta.url);
for (const channel of ["child", "worker"]) {
  const probe = spawnSync(process.execPath, [fileURLToPath(guardModule), channel], {
    timeout: 5000,
  });
  assert.equal(probe.status, 91, "keyless guard did not observe " + channel);
}

function terminal(root: string, script: string, args: string[], keyless = false) {
  const guard = keyless ? ["--import", guardModule.href] : [];
  const child = spawn(
    process.execPath,
    [...guard, join(import.meta.dirname, "../scripts/dev", script), ...args],
    {
      cwd: root,
      timeout: 90_000,
      killSignal: "SIGKILL",
    },
  );
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let error = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    error += chunk;
  });
  return {
    lines,
    done,
    answer(value: string) {
      child.stdin.write(value + "\n");
    },
    checkErrors() {
      assert(error === "", "unexpected terminal error output");
    },
    async close() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await done;
    },
  };
}

const { pins, cases } = await pendingFixture();
const { input } = item(cases, 0);
const end = 72 + input.readUInt32BE(68);
const saved = {
  head: { size: input.readUInt32BE(0), root: input.subarray(4, 36).toString("hex") },
  tracker: Uint8Array.from(input.subarray(36, 68)),
  submission: Uint8Array.from(input.subarray(72, end)),
};
function history(label: string) {
  const found = cases.find((entry) => entry.label === label);
  assert(found && found.input.subarray(0, end).equals(input.subarray(0, end)));
  return found.input.subarray(end);
}
const opening = history("the saved checkpoint");
const rival = history("a rival consumed the same revision");
const signed = observerFixture(pins, history("lost reply"));
const [leaf, credential] = item((await freshHistory(pins, opening)).leaves, 0);
const decoded = decode({ depth: 16, size: 1048576 }, leaf);
assert(decoded.ok && Array.isArray(decoded.value));
const handle: unknown = decoded.value[0];
assert(handle instanceof Uint8Array && handle.length === 32);
assert(Buffer.from(saved.submission).includes(credential));
const assignment = privateAssignment(pins, Buffer.from(handle), { credential, history: opening });
const code = hash("sha256", assignment);
const file = new File([Uint8Array.from(assignment)], "assignment.json");

const root = mkdtempSync(join(tmpdir(), "sv-custodian-terminal-"));
try {
  const folder = mkdtempSync(join(root, "voter-"));
  const archive = join(root, "observer.svj");
  const assignmentPath = join(root, "assignment.json");
  writeFileSync(archive, signed.bundle, { mode: 0o600 });
  writeFileSync(assignmentPath, assignment, { mode: 0o600 });
  const identities = holderIdentities();
  const voterIdentity = join(root, "voter-identity");
  const custodianIdentity = join(root, "custodian-identity");
  writeHolderIdentity(voterIdentity, identities.voter);
  writeHolderIdentity(custodianIdentity, identities.authority);
  identities.voter.key.fill(0);
  identities.authority.key.fill(0);

  const { retry } = await openHolderAssignment(file, code, folder, true);
  try {
    await retry.save(saved);
  } finally {
    retry.close();
  }
  const database = join(folder, "retry.sqlite");
  const encrypted = readFileSync(database);
  assert(
    !encrypted.includes(Buffer.from(saved.tracker)) &&
      !encrypted.includes(Buffer.from(saved.submission)),
  );
  const head = await verifyHead(pins, rival);
  const requests: string[] = [];
  const site = await startVoterServer({
    pins,
    voter: {
      async head() {
        return { ...head, history: rival };
      },
      async cast() {
        assert.fail("unexpected cast");
      },
    },
  });
  site.server.on("request", (request) => requests.push(request.method + " " + request.url));
  const custodian = terminal(root, "observer-custodian.ts", [custodianIdentity, archive]);
  try {
    const first = await custodian.lines.next();
    assert(
      !first.done && /^Custodian port [1-9]\d{0,4}$/.test(first.value),
      "missing custodian port",
    );
    const port = first.value.slice("Custodian port ".length);
    assert(Number(port) <= 65535);
    const voter = terminal(root, "voter-device.ts", ["--recover", "--custodian", folder], true);
    try {
      const prompts = [
        ["Private assignment file", assignmentPath],
        ["Assignment code", code],
        ["Voter site", site.origin],
        ["Choose check, retry or stop", "check"],
        ["Choose compare, observer or stop", "observer"],
        ["Observer code from a separate source", signed.code],
        ["Custodian channel identity folder", voterIdentity],
        ["Custodian port", port],
      ] as const;
      const transcript: string[] = [];
      let step = 0;
      for await (const line of voter.lines) {
        transcript.push(line);
        const prompt = prompts[step];
        if (prompt && line === prompt[0]) {
          voter.answer(prompt[1]);
          step++;
        }
      }
      assert.equal(await voter.done, 0);
      assert.equal(step, prompts.length);
      voter.checkErrors();
      assert.equal(await custodian.done, 0);
      assert((await custodian.lines.next()).done, "unexpected custodian output");
      custodian.checkErrors();
      assert.deepEqual(requests, ["POST /api/head"]);
      assert(transcript.includes("The observer’s signature matches the observer code you chose."));
      assert(transcript.includes("The signed records disagree."));
      assert(transcript.includes("First difference at position 7. Positions start at zero."));
      assert(
        !transcript.some(
          (line) =>
            line.startsWith("Receipt ") ||
            line.toLowerCase().includes(Buffer.from(saved.tracker).toString("hex")),
        ),
      );
      const dirs = readdirSync(folder).filter((name) => name !== "retry.sqlite");
      assert.equal(dirs.length, 1);
      const name = item(dirs, 0);
      assert.match(name, /^disputed-[a-f0-9-]{36}$/);
      const directory = join(folder, name);
      assert.deepEqual(readdirSync(directory).toSorted(), [name + ".sva", name + ".svj"]);
      assert(readFileSync(join(directory, name + ".sva")).equals(rival));
      assert(readFileSync(join(directory, name + ".svj")).equals(signed.bundle));
      assert(readFileSync(database).equals(encrypted));
      const original = await openHolderAssignment(file, code, folder, false);
      try {
        assert.deepEqual(await original.retry.read(), saved);
      } finally {
        original.retry.close();
      }
    } finally {
      await voter.close();
    }
  } finally {
    await custodian.close();
    await site.close();
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "The recovery terminal preserved the signed packet and both witnessed histories after contacting the custodian.",
);
