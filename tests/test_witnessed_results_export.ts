// Extend a real witnessed tally and replay its export in both the direct and
// intervening-entry cases. Merkle proofs are constructed by the independent log.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import {
  build,
  consistencyFrom,
  inclusionFrom,
  printCheckpoint,
  printNote,
  readCheckpoint,
  readNote,
  tileSource,
} from "./reference/log.ts";
import { cbor, generated, runExport, sha, signedExportFixture } from "./results-export-fixture.ts";
import { fixtureKey } from "./sig/composite.ts";

const { pins, svt, row, witness } = await signedExportFixture();
const file = runExport(pins, svt);
const good = row(sha(file));
const detached = good.attached(good.fields);
const args = ["verify-witnessed-results-export", "test", pins.definition, pins.election, generated];

// This generated election has an empty roll of submitted ballots. Read only
// its log entries and count rows, checking the final root against the SVT1 note.
function tallyLog() {
  assert.equal(svt.toString("ascii", 0, 4), "SVT1");
  let cursor = 4;
  function word() {
    const n = svt.readUInt32BE(cursor);
    cursor += 4;
    return n;
  }
  function readFrame() {
    const length = word();
    const start = cursor;
    cursor += length;
    assert(cursor <= svt.length);
    return svt.subarray(start, cursor);
  }
  const countEntries = word(),
    ceremony = word(),
    leaves = word(),
    changes = word(),
    ballots = word(),
    lifecycle = word(),
    counts = word();
  assert.equal(changes, 0);
  assert.equal(ballots, 0);
  for (let i = 0; i < 4; i++) readFrame();
  const note = readFrame();
  const entries = Array.from({ length: countEntries }, readFrame);
  for (let i = 0; i < ceremony + leaves * 2 + lifecycle; i++) readFrame();
  for (let i = 0; i < counts; i++) {
    entries.push(readFrame());
    readFrame();
  }
  assert.equal(cursor, svt.length);
  const checkpoint = readCheckpoint(readNote(note).text);
  assert.deepEqual(Buffer.from(build(entries).root), Buffer.from(checkpoint.root));
  return { entries, checkpoint };
}
const { entries, checkpoint } = tallyLog();
function check(packet: Buffer, reason?: string) {
  const reply = runPublicVerifier(".lake/build/bin/safevote", args, packet);
  assert.equal(reply.status, reason ? 1 : 0, reply.stdout.toString() + reply.stderr.toString());
  assert.deepEqual(reply.stdout, reason ? Buffer.from(`refuse ${reason}\n`) : file);
}
async function proofs(prefix: Buffer[], suffix: Buffer[], offset: number) {
  const tree = build([...prefix, ...suffix]);
  const index = prefix.length + offset;
  const source = tileSource(tree.tiles);
  const note = await witness(
    Buffer.from(printCheckpoint({ ...checkpoint, size: tree.size, root: tree.root })),
  );
  return {
    index: BigInt(index),
    note,
    inclusion: inclusionFrom(source, index, tree.size),
    consistency: consistencyFrom(source, prefix.length, tree.size),
  };
}
type Proof = Awaited<ReturnType<typeof proofs>>;
function attach(w: Proof, packet = detached) {
  return Buffer.concat([packet, frame(cbor([w.index, w.note, w.inclusion, w.consistency]))]);
}
const direct = await proofs(entries, [good.entry], 0);
check(attach(direct));
const extra = (tag: number) =>
  cbor(["extension", 1n, 0n, Buffer.alloc(32, tag), Buffer.alloc(32, tag + 1), []]);
const later = await proofs(entries, [extra(4), good.entry, extra(6)], 1);
check(attach(later));
check(detached, "invalid-wire");
check(attach({ ...later, index: BigInt(entries.length - 1) }), "log.consistency");
check(attach({ ...later, index: later.index + 1n }), "log.inclusion");
check(attach({ ...later, inclusion: later.inclusion.slice(1) }), "log.inclusion");
check(attach({ ...later, consistency: later.consistency.slice(1) }), "log.consistency");
const forgedPrefix = entries.with(0, extra(8));
check(attach(await proofs(forgedPrefix, [good.entry], 0)), "log.consistency");
const validNote = readNote(later.note);
const oneSigner = printNote({ ...validNote, lines: [item(validNote.lines, 0)] });
check(attach({ ...later, note: oneSigner }), "log.cosignature");
const line = item(validNote.lines, 0);
const changed = Buffer.from(line.signature);
changed[0] = changed.readUInt8(0) ^ 1;
check(
  attach({
    ...later,
    note: printNote({
      ...validNote,
      lines: validNote.lines.with(0, { ...line, signature: changed }),
    }),
  }),
  "log.signature",
);
const wrongRow = row(sha(file), fixtureKey(true));
const otherReceipt = await proofs(entries, [wrongRow.entry], 0);
check(attach(otherReceipt), "log.inclusion");
check(attach(otherReceipt, wrongRow.attached(wrongRow.fields)), "export.signature");
console.log("Verified direct and later witnessed results exports against their tally checkpoint.");
