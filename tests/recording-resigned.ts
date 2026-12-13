// A synthetic hybrid ballot has two valid fixed-width P-384 signatures.
// Only the original signed header entered the witnessed history.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecordingStore, Witness } from "../remote/format2/coordinator.ts";
import { frame, propose, type Pins } from "../remote/format2/recording.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";
import { cbor } from "./results-export-fixture.ts";
import { curves, fixedOf, rsOfFixed } from "./sig/ecdsa.ts";
import { contestFixture } from "./two-contest-fixture.ts";

function array(raw: Buffer): readonly Value[] {
  const result = decode({ size: 1048576, depth: 16 }, raw);
  assert(result.ok && typeof result.value === "object" && !(result.value instanceof Uint8Array));
  return result.value;
}

function signatureVariants(submission: Buffer): { again: Buffer; bad: Buffer } {
  assert.equal(submission.toString("ascii", 0, 4), "SVB1");
  const entryEnd = 8 + submission.readUInt32BE(4);
  const bodyEnd = entryEnd + 4 + submission.readUInt32BE(entryEnd);
  const entry = array(submission.subarray(8, entryEnd));
  const body = array(submission.subarray(entryEnd + 4, bodyEnd));
  const signature = item(body, 6);
  assert(signature instanceof Uint8Array);
  const curve = curves.find((v) => v.name === "p384");
  assert(curve);
  const end = 2 * curve.field;
  const [r, s] = rsOfFixed(curve, signature.subarray(-end));
  const changed = (otherS: bigint) => {
    const other = Buffer.concat([signature.subarray(0, -end), fixedOf(curve, r, otherS)]);
    assert(!other.equals(signature));
    const header = cbor(body.with(6, other));
    const changedEntry = cbor(entry.with(4, hash("sha256", header, "buffer")));
    // The original credential and encrypted part follow the two changed frames.
    return Buffer.concat([
      Buffer.from("SVB1"),
      frame(changedEntry),
      frame(header),
      submission.subarray(bodyEnd),
    ]);
  };
  return { again: changed(curve.n - s), bad: changed(0n) };
}

export function resignedFixture(): {
  pins: Pins;
  initial: Buffer;
  first: Buffer;
  again: Buffer;
  bad: Buffer;
  note: Buffer;
} {
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const { pin, election, view } = amendedFixture(fields);
  const { evidence, submission } = draftFixture();
  return {
    pins: { definition: pin, election },
    initial: evidence,
    first: submission,
    ...signatureVariants(submission),
    note: view.rules.note,
  };
}

const unexpected: Witness = async () => {
  throw Error("unexpected witness request");
};

export async function checkResignedRecording(
  open: (pins: Pins, initial?: Buffer) => Promise<RecordingStore>,
): Promise<void> {
  const { pins, initial, first, again, bad, note } = resignedFixture();
  const original = await propose(pins, initial, first);
  const alternative = await propose(pins, initial, again);
  assert.equal(alternative.tracker, original.tracker);
  assert.equal(alternative.position, original.position);
  assert.equal(alternative.revision, original.revision);
  assert.notDeepEqual(alternative.checkpoint, original.checkpoint);
  await assert.rejects(propose(pins, initial, bad), /ballot\.signature/);
  let store = await open(pins, initial);
  try {
    const before = await store.head();
    await assert.rejects(
      store.record(before, first, async () => {
        throw Error("interrupted witness");
      }),
      /interrupted witness/,
    );
    await assert.rejects(store.record(before, again, unexpected), /recording-pending/);
    assert.deepEqual(await store.head(), before);
    const receipt = await store.record(before, first, async (text) => {
      assert.deepEqual(text, Buffer.from(readNote(note).text));
      return note;
    });
    assert.equal(receipt.tracker, original.tracker);
    assert.equal(receipt.position, before.size);
    const after = await store.head();
    assert.equal(after.size, before.size + 1);
    assert.deepEqual(after.history, receipt.history);
    for (const target of [before, after]) {
      assert.deepEqual(await store.record(target, again, unexpected), receipt);
      assert.deepEqual(await store.head(), after);
    }
    await assert.rejects(store.record(before, bad, unexpected), /stale-head/);
    await store.freeze(after);
    store.close();
    store = await open(pins);
    assert.deepEqual(await store.record(before, again, unexpected), receipt);
    await assert.rejects(store.record(before, bad, unexpected), /recording-frozen/);
    assert.deepEqual(await store.state(), { ...after, frozen: true });
    assert.equal(await store.resume(unexpected), undefined);
  } finally {
    store.close();
  }
}

async function checkAdvancedHead(path: string): Promise<void> {
  const { pins, history, submissions, operators } = await contestFixture("districts");
  assert(submissions);
  const witness: Witness = async (checkpoint) => operators.witness(checkpoint);
  const store = await openRecordingStore(path, pins, history);
  try {
    const original = await store.record(await store.head(), submissions.original, witness);
    const other = await store.record(await store.head(), submissions.east, witness);
    assert.notEqual(other.tracker, original.tracker);
    assert.equal(other.position, original.position + 1);
    const tip = await store.head();
    assert.equal(tip.size, original.position + 2);
    assert.deepEqual(tip.history, other.history);
    const { again } = signatureVariants(submissions.original);
    assert.deepEqual(await store.record(tip, again, unexpected), original);
    assert.deepEqual(await store.head(), tip);
    assert.equal(await store.resume(unexpected), undefined);
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), "sv-resigned-"));
  try {
    await checkResignedRecording((pins, initial) =>
      openRecordingStore(join(dir, "recording.sqlite"), pins, initial),
    );
    await checkAdvancedHead(join(dir, "advanced.sqlite"));
    process.stdout.write(
      "SQLite preserved the first witnessed receipt across re-signing and restart.\n",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
