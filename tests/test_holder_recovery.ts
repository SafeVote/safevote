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
import { en } from "../ui/i18n/locales/en/voter.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { observerFixture } from "./observer-fixture.ts";
import { badWitness } from "./pending-fixture.ts";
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

const checkedPending = "The checked history ends before the saved ballot.";
type Interrupt = "queued" | "receipt" | { reading: Promise<void> };
type Command =
  | "check"
  | "retry"
  | "stop"
  | { compare: string }
  | { observer: string; code: string };

async function recover(
  folder: string,
  origin: string,
  commands: (Command | { retryAfter(): Promise<void> })[],
  interrupt?: Interrupt,
) {
  // Fail if recovery starts a device or a draft worker. For the publication
  // test, hold the real write's reply until the terminal has handled SIGINT.
  const guard =
    "data:text/javascript," +
    encodeURIComponent(`
    import { subscribe } from "node:diagnostics_channel";
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    for (const channel of ["child_process", "worker_threads"])
      subscribe(channel, () => process.exit(91));
    // Check the signed copy at the fixture's own witness time.
    if (${commands.some((step) => typeof step === "object" && "observer" in step)}) Date.now = () => 1800000011000;
    if (${interrupt === "receipt"}) {
      const write = fs.writeFile;
      fs.writeFile = async (...args) => {
        await write(...args);
        if (String(args[0]).includes("/.receipt-")) {
          const stopped = new Promise(resolve => process.once("SIGINT", resolve));
          process.kill(process.pid, "SIGINT");
          await stopped;
          console.log("Interrupted before publication");
        }
      };
      syncBuiltinESMExports();
    }
  `);
  const child = spawn(process.execPath, ["--import", guard, script, "--recover", folder], {
    cwd: root,
    timeout: interrupt && interrupt !== "receipt" ? 15000 : 120000,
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
    let previous: Command | undefined;
    for (const step of commands) {
      const notice = await line();
      notices.push(notice);
      assert.match(await line(), /^Check the history, retry the exact saved ballot/);
      if (typeof previous === "object")
        assert.equal(
          await line(),
          "observer" in previous
            ? "The observer check failed. Check the code and bundle and try again."
            : "The second history could not be checked.",
        );
      if (notice === checkedPending) assert.match(await line(), /^Use compare .*observer .*\.svj/);
      let action: Command;
      if (typeof step === "object" && "retryAfter" in step) {
        await step.retryAfter();
        action = "retry";
      } else action = step;
      const choice =
        typeof action === "string" ? action : "compare" in action ? "compare" : "observer";
      await answer(
        notice === checkedPending
          ? "Choose check, retry, compare, observer or stop"
          : "Choose check, retry or stop",
        interrupt === "queued" ? choice + "\nquit" : choice,
      );
      previous = action;
      if (typeof action === "object") {
        if ("compare" in action) await answer("Second voting history file", action.compare);
        else {
          await answer("Observer code from a separate source", action.code);
          await answer("Observer history bundle file", action.observer);
        }
      }
    }
    if (typeof interrupt === "object") {
      await Promise.race([interrupt.reading, done]);
      assert.equal(child.exitCode, null);
      assert.equal(child.signalCode, null);
      child.stdin.write("quit\n");
    } else if (interrupt === "receipt")
      assert.equal(await line(), "Interrupted before publication");
    else if (commands.at(-1) === "stop")
      assert.match(await line(), /^Stopped\. Keep the private folder/);
    else if (typeof previous === "object") {
      const count = "observer" in previous ? 7 : 5;
      for (let i = 0; i < count; i++) notices.push(await line());
    } else if (!interrupt) assert.equal(await line(), "Receipt " + join(folder, "receipt.json"));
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
  let dropFirstCastReply = true;
  let disconnect: (() => void) | undefined;
  let pauseHead: (() => Promise<void>) | undefined;
  const site = await startVoterServer({
    pins,
    voter: {
      async head() {
        const result = await voter.head();
        await pauseHead?.();
        return result;
      },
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
    if (request.url === "/api/cast" && dropFirstCastReply) {
      dropFirstCastReply = false;
      disconnect = () => response.destroy();
    }
    calls.push(request.url ?? "");
  });
  try {
    const folder = join(root, "holder");
    const pending = "Your saved ballot is still unconfirmed.";
    // The server is still at size 9. A separate, genuinely witnessed file
    // contains the exact ballot at position 9. Neither file authorizes a cast
    // or a receipt. A bad witness must leave the original comparison available.
    const review = join(root, "review");
    const damaged = join(root, "damaged.sva");
    const observer = join(root, "observer.sva");
    writeFileSync(damaged, badWitness(recorded), { mode: 0o600, flag: "wx" });
    writeFileSync(observer, recorded, { mode: 0o600, flag: "wx" });
    await retrySlot(review, true);
    const findings = (...source: string[]) => [
      pending,
      checkedPending,
      checkedPending,
      checkedPending,
      "From the voting service — This record ends just before your ballot’s expected position.",
      "From your file — Your signed ballot appears at the expected position. This check doesn’t issue a receipt or tell you whether your vote counted.",
      ...source,
      "The second record adds entries after the end of the first.",
      "Keep your private folder and contact the organizer for help. Do not send your private files.",
    ];
    assert.deepEqual(
      await recover(review, site.origin, [
        "check",
        { compare: join(root, "missing.sva") },
        { compare: damaged },
        { compare: observer },
      ]),
      findings("The source of this file is unconfirmed."),
    );
    assert.deepEqual(calls, ["/api/head"]);
    assert.equal(notes, 0);
    assert.deepEqual(await retrySlot(review), saved);
    assert.deepEqual(readdirSync(review), ["retry.sqlite"]);
    assert(readFileSync(observer).equals(recorded));
    calls.length = 0;

    // Keep the witnessed history intact. A different code or an edit to
    // the signed collection time must fail without falling back to raw compare.
    for (const [status, timestamp] of [
      ["recent", "2027-01-15T08:00:11Z"],
      ["outside-window", "2027-01-14T08:00:10Z"],
    ] as const) {
      const { bundle, code, collectedAt } = observerFixture(pins, recorded, timestamp);
      const bundleFile = join(root, status + ".svj");
      const alteredFile = join(root, status + "-altered.svj");
      const altered = Buffer.from(bundle);
      const time = altered.indexOf(collectedAt);
      assert(time >= 0);
      altered.write("2025", time);
      writeFileSync(bundleFile, bundle, { mode: 0o600, flag: "wx" });
      writeFileSync(alteredFile, altered, { mode: 0o600, flag: "wx" });
      const wrongCode = (code.startsWith("0") ? "1" : "0") + code.slice(1);
      assert.deepEqual(
        await recover(review, site.origin, [
          "check",
          { observer: bundleFile, code: wrongCode },
          { observer: alteredFile, code },
          { observer: bundleFile, code },
        ]),
        findings(
          en.observerVerified,
          en[`observer.${status}`] + " " + en.observerWindow,
          en.observerLimits,
        ),
      );
      assert.deepEqual(calls, ["/api/head"]);
      assert.equal(notes, 0);
      assert.deepEqual(await retrySlot(review), saved);
      assert.deepEqual(readdirSync(review), ["retry.sqlite"]);
      assert(readFileSync(bundleFile).equals(bundle));
      calls.length = 0;
    }

    assert.deepEqual(await retrySlot(folder, true), saved);
    assert.deepEqual(await recover(folder, site.origin, ["check", "retry", "stop"]), [
      pending,
      checkedPending,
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
    // Both processes load the same encrypted slot after the lost reply.
    // Hold the first at its prompt until the second finishes a read-only
    // history check, publishes the receipt and clears the shared slot.
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head"]);
    calls.length = 0;
    let published: bigint | undefined;
    const retried = await recover(folder, site.origin, [
      {
        async retryAfter() {
          assert.deepEqual(calls, []);
          assert.deepEqual(await recover(folder, site.origin, ["check"]), [pending]);
          assert.deepEqual(calls, ["/api/head"]);
          assert.equal(readFileSync(target, "utf8"), receipt);
          published = statSync(target, { bigint: true }).ino;
          assert.equal(await retrySlot(folder), undefined);
          assert.equal(notes, 1);
          assert((await store.head()).history.equals(recorded));
        },
      },
    ]);
    // The first can only resend its cached bytes. The server checks the
    // exact head and packet above, and must return the original signed log.
    assert.deepEqual(retried, [pending]);
    assert.deepEqual(calls, ["/api/head", "/api/cast"]);
    assert.equal(notes, 1);
    assert((await store.head()).history.equals(recorded));
    assert.equal(statSync(target, { bigint: true }).ino, published);
    assert.equal(readFileSync(target, "utf8"), receipt);
    assert.equal(statSync(target).mode & 0o077, 0);
    assert.equal(await retrySlot(folder), undefined);
    assert.deepEqual(readdirSync(folder).toSorted(), ["receipt.json", "retry.sqlite"]);
    calls.length = 0;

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
    assert.deepEqual(calls, ["/api/cast"]);

    const cancelled = join(root, "cancelled");
    await retrySlot(cancelled, true);
    async function unchanged() {
      assert.deepEqual(await retrySlot(cancelled), saved);
      assert.deepEqual(readdirSync(cancelled), ["retry.sqlite"]);
    }
    calls.length = 0;
    // Quit in the same input chunk as retry must supersede the queued answer.
    await recover(cancelled, site.origin, ["retry"], "queued");
    assert.deepEqual(calls, []);
    await unchanged();

    // Keep stdin open and withhold the exact history until the child exits.
    // Waiting for the next prompt to notice quit would hang here.
    const reading = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    pauseHead = () => {
      reading.resolve();
      return release.promise;
    };
    try {
      await recover(cancelled, site.origin, ["check"], { reading: reading.promise });
    } finally {
      pauseHead = undefined;
      release.resolve();
    }
    assert.deepEqual(calls, ["/api/head"]);
    await unchanged();

    await recover(cancelled, site.origin, ["check"], "receipt");
    assert.deepEqual(calls, ["/api/head", "/api/head"]);
    await unchanged();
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
console.log(
  "Keyless holder recovery: lost reply, protected receipt, raw and signed observer comparisons, concurrent exact retry",
);
