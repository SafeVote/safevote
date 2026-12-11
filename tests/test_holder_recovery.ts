// Recover East's first signed ballot from the public amended-election fixture.
// Only the recorder uses the native CLI. The holder has no enrollment or key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { frame } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { readNote, treeHash } from "./reference/log.ts";

function field(bytes: Buffer, index: number) {
  const row = decode({ depth: 16, size: 1048576 }, bytes);
  assert(row.ok && Array.isArray(row.value));
  const value: unknown = row.value[index];
  assert(value instanceof Uint8Array && value.length === 32);
  return Buffer.from(value);
}
const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes } = amendedFixture(fields);
const pins = { definition: pin, election };
const history = item(prefixes, 1),
  recorded = item(prefixes, 2);
const entry = item(view.rules.entries, 9);
const [body, credential, parts] = item(view.ballots, 1);
assert.equal(parts.length, 1);
const submission = Buffer.concat([
  Buffer.from("SVB1"),
  frame(entry),
  frame(body),
  frame(credential),
  Buffer.of(0, 0, 0, 1),
  frame(item(parts, 0)),
]);
const tracker = field(entry, 3);
const head = {
  size: 9,
  root: Buffer.from(treeHash(view.rules.entries.slice(0, 9))).toString("hex"),
};
const saved = { head, tracker: Uint8Array.from(tracker), submission: Uint8Array.from(submission) };
const raw = privateAssignment(pins, field(item(view.leaves, 2)[0], 0), { credential, history });
const expected = hash("sha256", raw);
const receipt = JSON.stringify({
  pin,
  code: election,
  tracker: tracker.toString("hex"),
  revision: 1,
});
const script = fileURLToPath(new URL("../scripts/dev/voter-device.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "sv-holder-recovery-"));
const path = join(root, "assignment.json");

async function retrySlot(folder: string, create = false) {
  if (create) mkdirSync(folder, { mode: 0o700 });
  const file = new File([Uint8Array.from(raw)], "assignment.json");
  const { retry } = await openHolderAssignment(file, expected, folder, create);
  try {
    if (create) await retry.save(saved);
    return await retry.read();
  } finally {
    retry.close();
  }
}

async function recover(folder: string, origin: string, commands: ("check" | "retry" | "stop")[]) {
  // Fail if recovery starts either a key-generating device process or
  // a draft worker. Leave the real file and network operations untouched.
  const guard =
    "data:text/javascript," +
    encodeURIComponent(`
    import { subscribe } from "node:diagnostics_channel";
    for (const channel of ["child_process", "worker_threads"])
      subscribe(channel, () => process.exit(91));
  `);
  const child = spawn(process.execPath, ["--import", guard, script, "--recover", folder], {
    cwd: root,
    timeout: 120000,
    killSignal: "SIGKILL",
  });
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (part: string) => {
    errors += part;
  });
  async function line() {
    const next = await lines.next();
    assert(!next.done, errors);
    return next.value;
  }
  async function answer(prompt: string, value: string) {
    assert.equal(await line(), prompt);
    child.stdin.write(value + "\n");
  }
  try {
    await answer("Private assignment file", path);
    await answer("Assignment code", expected);
    await answer("Voter site", origin);
    const notices: string[] = [];
    for (const choice of commands) {
      notices.push(await line());
      assert.match(await line(), /^Check the history, retry the exact saved ballot/);
      await answer("Choose check, retry or stop", choice);
    }
    if (commands.at(-1) === "stop")
      assert.match(await line(), /^Stopped\. Keep the private folder/);
    else assert.equal(await line(), "Receipt " + join(folder, "receipt.json"));
    assert.equal(await done, 0, errors);
    assert.equal(errors, "");
    assert((await lines.next()).done);
    return notices;
  } finally {
    child.kill("SIGKILL");
    await done;
  }
}

async function exercise() {
  const store = await openRecordingStore(join(root, "record.sqlite"), pins, history);
  const signed = item(fields, 45);
  let notes = 0;
  const { voter } = electionService(store, async (text) => {
    assert.equal(++notes, 1);
    assert(text.equals(readNote(signed).text));
    return signed;
  });
  const calls: string[] = [];
  let disconnect: (() => void) | undefined;
  const site = await startVoterServer({
    pins,
    voter: {
      head: voter.head,
      async cast(expectedHead, bytes) {
        assert.deepEqual(expectedHead, head);
        assert(submission.equals(bytes));
        const result = await voter.cast(expectedHead, bytes);
        assert(recorded.equals(result.history));
        disconnect?.();
        disconnect = undefined;
        return result;
      },
    },
  });
  site.server.on("request", (request, response) => {
    if (request.url === "/api/cast" && !calls.includes("/api/cast"))
      disconnect = () => response.destroy();
    calls.push(request.url ?? "");
  });
  try {
    const folder = join(root, "holder");
    const pending = "Your saved ballot is still unconfirmed.";
    assert.deepEqual(await retrySlot(folder, true), saved);
    assert.deepEqual(await recover(folder, site.origin, ["check", "retry", "stop"]), [
      pending,
      "The checked history ends before the saved ballot.",
      pending,
    ]);
    assert.deepEqual(calls, ["/api/head", "/api/cast"]);
    assert((await store.head()).history.equals(recorded));
    assert.deepEqual(await retrySlot(folder), saved);
    assert.deepEqual(readdirSync(folder), ["retry.sqlite"]);

    // Even a verified history cannot clear the retry slot if publishing
    // the matching receipt would overwrite a different file.
    const target = join(folder, "receipt.json");
    writeFileSync(target, "another receipt", { mode: 0o600, flag: "wx" });
    assert.deepEqual(await recover(folder, site.origin, ["check", "stop"]), [
      pending,
      "The voting history could not be checked.",
    ]);
    assert.equal(readFileSync(target, "utf8"), "another receipt");
    assert.deepEqual(await retrySlot(folder), saved);
    unlinkSync(target);
    assert.deepEqual(await recover(folder, site.origin, ["check"]), [pending]);
    assert.equal(readFileSync(target, "utf8"), receipt);
    assert.equal(statSync(target).mode & 0o077, 0);
    assert.equal(await retrySlot(folder), undefined);
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head", "/api/head"]);

    // A second stopped copy models a crash after receipt publication
    // but before clear. Retrying the same signed packet is idempotent.
    const other = join(root, "interrupted");
    await retrySlot(other, true);
    const existing = join(other, "receipt.json");
    writeFileSync(existing, receipt, { mode: 0o600, flag: "wx" });
    assert.deepEqual(await recover(other, site.origin, ["retry"]), [pending]);
    assert.equal(readFileSync(existing, "utf8"), receipt);
    assert.equal(await retrySlot(other), undefined);
    assert.deepEqual(readdirSync(other).toSorted(), ["receipt.json", "retry.sqlite"]);
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head", "/api/head", "/api/cast"]);
    assert.equal(notes, 1);
    assert((await store.head()).history.equals(recorded));
  } finally {
    await site.close();
    store.close();
  }
}
try {
  writeFileSync(path, raw, { mode: 0o600, flag: "wx" });
  await exercise();
} finally {
  rmSync(root, { force: true, recursive: true });
}
console.log("Keyless holder recovery: lost reply, protected receipt, local check and exact retry");
