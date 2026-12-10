import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { printNote, readNote } from "./reference/log.ts";
import { openRecordingStore, type Witness } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";

const { evidence, submission, changedEvidence, review } = draftFixture();
const { pin, election, view } = amendedFixture();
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
  const path = join(dir, "test.sqlite");
  const open = () => openRecordingStore(path, pins);
  await assert.rejects(open(), /ENOENT/);
  const initial = await openRecordingStore(path, pins, evidence);
  const prior = await initial.head();
  assert.equal(prior.size, 12);
  assert(prior.history.equals(evidence));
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
  const fast = await b.record(prior, submission, witness);
  await assert.rejects(b.freeze(prior), /stale-head/);
  const final = await b.head();
  assert.deepEqual(await b.freeze(final), final);
  release.resolve();
  assert.deepEqual(await slow, fast);
  assert(fast.history.equals(changedEvidence));
  assert.deepEqual(await b.record(prior, submission, unexpected), fast);
  assert.equal((await a.head()).size, 13);
  a.close();
  b.close();
  const reopened = await openRecordingStore(race, pins);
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
  empty.close();
  console.log(
    "Format 2 recording recovered from two process exits and a transaction failure. Racing writers returned the original witnessed history.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
