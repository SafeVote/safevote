import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { ChildProcess, spawnSync } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { fileURLToPath } from "node:url";
import { printNote, readNote } from "./reference/log.ts";
import { openRecordingStore, type Witness } from "../remote/format2/store.ts";
import { checkRecording } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { expectRecordingCalls } from "./recording-calls.ts";
import { checkRecordingRetries } from "./recording-retries.ts";

const { evidence, submission, changedEvidence, review } = draftFixture();
const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes } = amendedFixture(fields);
const pins = { definition: pin, election };
const { note } = view.rules;
const signed = readNote(note);
const renewed = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
assert(!note.equals(renewed));
const witness: Witness = async (text) => {
  assert(text.equals(signed.text));
  return note;
};
const unexpected: Witness = async () => {
  throw Error("unexpected signing");
};

// Abrupt process exit after reservation, or after commit with no reply.
const childPath = process.argv[2];
if (childPath) {
  const child = await openRecordingStore(childPath, pins);
  if (process.argv[3] === "reserve") {
    await child.record(await child.head(), submission, async (text) => {
      assert(text.equals(signed.text));
      process.exit(41);
    });
  } else {
    const result = await child.resume(witness);
    assert(result?.history.equals(changedEvidence));
    process.exit(42);
  }
  throw Error("child failed to reach interruption");
}

const dir = mkdtempSync(join(tmpdir(), "sv2-recording-"));
try {
  // The signed manual rehearsal profile needs no clock to record, retry or freeze.
  await checkRecordingRetries(
    (initial) =>
      openRecordingStore(join(dir, "retry.sqlite"), pins, initial, () => {
        throw Error("unexpected clock read");
      }),
    witness,
  );
  const path = join(dir, "test.sqlite");
  const open = () => openRecordingStore(path, pins);
  await assert.rejects(open(), /ENOENT/);
  const initial = await openRecordingStore(path, pins, evidence);
  const prior = await initial.head();
  assert.deepEqual(await initial.state(), { ...prior, frozen: false });
  assert.equal(prior.size, 12);
  assert(prior.history.equals(evidence));
  // Neither a caller-owned buffer nor matching head metadata can stand
  // in for the actual history currently held by the store.
  (await initial.head()).history.fill(0);
  assert.deepEqual(await initial.head(), prior);
  const modified = new DatabaseSync(path);
  try {
    const replace = modified.prepare("UPDATE history SET history=? WHERE size=?");
    replace.run(evidence.subarray(1), prior.size);
    await assert.rejects(initial.head(), /invalid-wire/);
    await assert.rejects(open(), /invalid-wire/);
    replace.run(evidence, prior.size);
    assert.deepEqual(await initial.head(), prior);
  } finally {
    modified.close();
  }
  await assert.rejects(openRecordingStore(path, pins, evidence), /EEXIST/);
  await assert.rejects(
    openRecordingStore(path, { ...pins, definition: election }),
    /wrong-election/,
  );
  await assert.rejects(
    initial.record({ ...prior, size: 11 }, submission, unexpected),
    /stale-head/,
  );
  await assert.rejects(
    initial.record({ ...prior, root: "0".repeat(64) }, submission, unexpected),
    /stale-head/,
  );
  await assert.rejects(initial.record(prior, submission.subarray(1), unexpected), /invalid-wire/);
  assert.equal(await initial.resume(unexpected), undefined);
  initial.close();

  // Manual elections created before scheduling had no clock column.
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec("ALTER TABLE election DROP COLUMN high");
  } finally {
    legacy.close();
  }

  function interrupt(phase: string, status: number): void {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), path, phase], {
      timeout: 60000,
    });
    assert.equal(child.status, status, child.stderr.toString());
  }
  interrupt("reserve", 41);
  const resumed = await open();
  assert.deepEqual(await resumed.head(), prior);
  await assert.rejects(
    resumed.resume(async () => Buffer.from("invalid")),
    /log\.|encoding\./,
  );
  assert.deepEqual(await resumed.head(), prior);
  // Fail between the insert of the new history and the update of its slot.
  const fault = new DatabaseSync(path);
  fault.exec(
    "CREATE TRIGGER stop_write BEFORE UPDATE ON slots BEGIN SELECT RAISE(ABORT, 'interrupted'); END",
  );
  await assert.rejects(resumed.resume(witness), /interrupted/);
  assert.deepEqual(await resumed.head(), prior);
  fault.exec("DROP TRIGGER stop_write");
  fault.close();
  resumed.close();
  interrupt("commit", 42);
  const recovered = await open();
  const saved = await recovered.record(prior, submission, unexpected);
  assert.equal(saved.position, 12);
  assert.equal(saved.tracker, review.subarray(4, 36).toString("hex"));
  assert(saved.history.equals(changedEvidence));
  assert.equal(await recovered.resume(unexpected), undefined);
  assert.deepEqual(await recovered.head(), {
    size: 13,
    root: saved.root,
    history: changedEvidence,
  });
  recovered.close();

  // Both connections reserve the very same bytes. The slower signature
  // cannot replace the first reply, even though its note is also valid.
  const race = join(dir, "race.sqlite");
  const a = await openRecordingStore(race, pins, evidence);
  const b = await openRecordingStore(race, pins);
  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const mutable = Buffer.from(submission);
  const slow = a.record(prior, mutable, async (text) => {
    assert(text.equals(signed.text));
    requested.resolve();
    await release.promise;
    return renewed;
  });
  mutable.fill(0);
  await Promise.race([
    requested.promise,
    slow.then(() => {
      throw Error("missing signer");
    }),
  ]);
  await assert.rejects(b.freeze(prior), /recording-pending/);
  assert.deepEqual(await b.state(), { ...prior, frozen: false });
  // Only the winner can reuse Lean's report. Test a mutated return value
  // and a different stored packet under the same head metadata separately.
  const windows: string[] = [];
  function watch(event: unknown) {
    if (
      event &&
      typeof event === "object" &&
      "process" in event &&
      event.process instanceof ChildProcess &&
      event.process.spawnargs[1] === "verify-window"
    )
      windows.push("checked");
  }
  const channel = "tracing:child_process.spawn:start";
  subscribe(channel, watch);
  const fast = await b.record(prior, submission, witness);
  const original = Buffer.from(fast.history);
  fast.history.fill(0);
  try {
    assert.deepEqual((await b.head()).history, changedEvidence);
    assert.deepEqual(windows, []);
    const external = new DatabaseSync(race);
    try {
      const edit = external.prepare("UPDATE history SET history=? WHERE size=?");
      edit.run(fast.history, prior.size + 1);
      await assert.rejects(b.head(), /invalid-wire/);
      assert.deepEqual(windows, ["checked"]);
      const alternate = await checkRecording(pins, evidence, submission, renewed);
      assert.equal(alternate.root, fast.root);
      assert(!alternate.history.equals(original));
      edit.run(alternate.history, prior.size + 1);
      assert.deepEqual((await b.head()).history, alternate.history);
      assert.deepEqual(windows, ["checked", "checked"]);
      edit.run(original, prior.size + 1);
      assert.deepEqual((await b.head()).history, original);
    } finally {
      external.close();
    }
  } finally {
    unsubscribe(channel, watch);
    original.copy(fast.history);
  }
  await assert.rejects(b.freeze(prior), /stale-head/);
  const final = await b.head();
  assert.deepEqual(await b.freeze(final), final);
  assert.deepEqual(await a.state(), { ...final, frozen: true });
  release.resolve();
  assert.deepEqual(await slow, fast);
  assert(fast.history.equals(changedEvidence));
  assert.deepEqual(await b.record(prior, submission, unexpected), fast);
  assert.equal((await a.head()).size, 13);
  a.close();
  b.close();
  const reopened = await openRecordingStore(race, pins);
  assert.deepEqual(await reopened.state(), { ...final, frozen: true });
  assert.deepEqual(await reopened.freeze(final), final);
  assert.deepEqual(await reopened.record(prior, submission, unexpected), fast);
  await assert.rejects(
    reopened.reissue(final, Buffer.from([1]), Buffer.from([2]), unexpected),
    /recording-frozen/,
  );
  reopened.close();

  // A valid submission arriving after freeze cannot even request a signature.
  const empty = await openRecordingStore(join(dir, "empty.sqlite"), pins, evidence);
  assert.deepEqual(await empty.freeze(prior), prior);
  await assert.rejects(empty.record(prior, submission, unexpected), /recording-frozen/);
  assert.equal(await empty.resume(unexpected), undefined);
  // A freeze may only name the verified latest row, with no pending slot.
  const damage = new DatabaseSync(join(dir, "empty.sqlite"));
  try {
    damage.prepare("UPDATE frozen SET root=?").run("0".repeat(64));
    await assert.rejects(empty.state(), /damaged-history/);
    damage.prepare("UPDATE frozen SET root=?").run(prior.root);
    damage
      .prepare("INSERT INTO slots VALUES(?,?,?,NULL)")
      .run(prior.size, submission, Buffer.alloc(0));
    await assert.rejects(empty.state(), /damaged-history/);
  } finally {
    damage.close();
    empty.close();
  }

  // Start just before West's replacement. The next two signed checkpoints
  // cover the replacement and the ballot cast with that new credential.
  const pollPath = join(dir, "poll.sqlite");
  const opening = item(prefixes, 3);
  const [position, body, credential] = item(view.replacements, 0);
  const replacementNote = item(fields, 47);
  const poll = await openRecordingStore(pollPath, pins, opening);
  const before = await poll.head();
  assert.equal(before.size, position);
  await assert.rejects(
    poll.reissue(before, body, credential, async () => {
      throw Error("offline");
    }),
    /offline/,
  );
  poll.close();

  await assert.rejects(openRecordingStore(pollPath, { ...pins, election: pin }), /wrong-election/);
  const pending = await openRecordingStore(pollPath, pins);
  let calls = 0;
  const signReplacement: Witness = async (text) => {
    calls++;
    assert(text.equals(readNote(replacementNote).text));
    return replacementNote;
  };
  // Reordering the valid signatures preserves the size and root, but the
  // opening must match the original witnessed bytes exactly.
  const openingNote = item(fields, 46);
  const { text, lines } = readNote(openingNote);
  const altered = Buffer.from(opening);
  const offset = altered.indexOf(openingNote);
  assert(offset >= 0);
  Buffer.from(printNote({ text, lines: lines.toReversed() })).copy(altered, offset);
  assert(!altered.equals(opening));
  await assert.rejects(
    pending.recoverPoll(altered, body, credential, signReplacement),
    /wrong-opening/,
  );
  await assert.rejects(
    pending.recoverPoll(opening, body.subarray(1), credential, signReplacement),
    /unexpected-replacement/,
  );
  // The supervisor's drained checkpoint takes precedence over a
  // self-consistent database snapshot from a different moment.
  for (const retained of [
    { size: before.size, root: before.root, frozen: true },
    { size: prior.size, root: prior.root, frozen: false },
  ]) {
    await assert.rejects(
      pending.recoverPoll(opening, body, credential, signReplacement, retained),
      /stale-head/,
    );
  }
  assert.equal(calls, 0);
  assert.deepEqual(await pending.head(), before);
  const recoveredPoll = await pending.recoverPoll(opening, body, credential, signReplacement);
  assert.equal(calls, 1);
  assert.deepEqual(recoveredPoll.head, prior);
  assert.equal(recoveredPoll.frozen, false);
  assert.deepEqual(recoveredPoll.replacement?.before, before);
  const result = await pending.reissue(before, body, credential, unexpected);
  assert.deepEqual(recoveredPoll.replacement?.result, result);
  assert.equal(result.effect, "void-earlier");
  assert(result.history.equals(evidence));
  pending.close();

  const replaced = await openRecordingStore(pollPath, pins);
  // A later checkpoint in the database cannot stand in for the original.
  await assert.rejects(
    replaced.recoverPoll(evidence, body, credential, unexpected),
    /wrong-opening/,
  );
  await assert.rejects(
    replaced.recoverPoll(opening, body, item(view.leaves, 0)[1], unexpected),
    /unexpected-replacement/,
  );
  assert.deepEqual(
    await replaced.recoverPoll(opening, body, credential, unexpected),
    recoveredPoll,
  );
  // A fresh ballot without an independent custody journal still uses both checks.
  await expectRecordingCalls(pins, ["propose-recording", "check-recording"], () =>
    replaced.record(prior, submission, witness),
  );
  await replaced.freeze(final);
  replaced.close();
  const closed = await openRecordingStore(pollPath, pins);
  assert.deepEqual(await closed.recoverPoll(opening, body, credential, unexpected), {
    head: final,
    frozen: true,
    replacement: { before, result },
  });
  closed.close();
  console.log(
    "Format 2 recording recovered from two process exits and a transaction failure. Racing writers returned the original witnessed history.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
