import assert from "node:assert/strict";
import {
  decodeDelta,
  deltaLimit,
  encodeDelta,
  historyLimit,
} from "../remote/format2/prefix-delta.ts";

function words(...values: number[]) {
  const bytes = Buffer.alloc(4 * values.length);
  values.forEach((value, i) => bytes.writeUInt32BE(value, 4 * i));
  return bytes;
}

function roundTrip(prior: Buffer | undefined, history: Buffer) {
  const delta = encodeDelta(prior, history);
  assert(delta.length <= history.length + 8);
  // SQLite returns a Uint8Array. Its view need not start at byte zero.
  const view = new Uint8Array(delta.length + 6);
  view.set(delta, 3);
  const restored = decodeDelta(prior, view.subarray(3, -3));
  assert.deepEqual(restored, history);
  assert.deepEqual(encodeDelta(prior, restored), delta);
  view.fill(0);
  assert.deepEqual(restored, history);
  return delta;
}

const a = Buffer.alloc(4096, 1);
const b = Buffer.alloc(4096, 2);
const c = Buffer.alloc(4096, 3);
const prior = Buffer.concat([a, b, c]);
const first = roundTrip(undefined, prior);
assert.deepEqual(first, prior);
first.fill(0);
assert.equal(prior[0], 1);
const literal = Buffer.from([0, 255, 1, 0]);
assert.deepEqual(roundTrip(prior, literal), Buffer.concat([words(0, 4), literal]));
assert.deepEqual(roundTrip(prior, prior), words(1, prior.length, 0, 0, prior.length));

// Reordered sections, unaligned insertions, deletions, both directions of
// match extension, a final literal and an actual view of the prior buffer.
const edited = Buffer.concat([
  literal,
  c,
  literal,
  a.subarray(4091),
  b,
  c.subarray(0, 31),
  literal,
]);
const encoded = roundTrip(prior, edited);
assert.deepEqual(
  encoded,
  Buffer.concat([
    words(2, edited.length, 4, 8192, 4096),
    literal,
    words(4, 4091, 5 + 4096 + 31),
    literal,
    literal,
  ]),
);
const restored = decodeDelta(prior, encoded);
restored.fill(0);
assert.deepEqual(prior, Buffer.concat([a, b, c]));
assert.deepEqual(decodeDelta(prior, encoded), edited);
roundTrip(prior, prior.subarray(17, -23));

// Too many spans and too many false hits on the same six-byte anchor
// each fall back to a single bounded literal, with no partial copy plan.
for (const history of [
  Buffer.concat(Array<Buffer>(33).fill(a)),
  Buffer.concat([Buffer.alloc(64, 1), literal, b]),
]) {
  assert.deepEqual(roundTrip(prior, history), Buffer.concat([words(0, history.length), history]));
}

const invalid = /invalid-prefix/;
const max = 0xffffffff;
for (const bad of [
  Buffer.alloc(0),
  Buffer.alloc(7),
  words(0, 0),
  words(0, max),
  words(33, 1),
  words(max, 1),
  words(1, 4096, 0, 0),
  words(1, 4096, max, 0, 4096),
  words(1, 4096, 0, max, 4096),
  words(1, 4096, 0, 0, max),
  words(1, 4096, 0, 8193, 4096),
  words(1, 4095, 0, 0, 4095),
  words(1, 4095, 0, 0, 4096),
  words(1, 4097, 0, 0, 4096),
  words(1, 4096, 1, 0, 4096),
  words(1, 4096, 0, 0, 4096, 7),
  // These reconstruct the same bytes as a single maximal copy.
  Buffer.concat([words(0, prior.length), prior]),
  words(2, prior.length, 0, 0, 4096, 0, 4096, 8192),
  Buffer.concat([words(1, prior.length, 1, 1, prior.length - 1), prior.subarray(0, 1)]),
]) {
  assert.throws(() => decodeDelta(prior, bad), invalid);
}
const repeated = Buffer.concat([a, a]);
assert.throws(() => decodeDelta(repeated, words(1, 4096, 0, 4096, 4096)), invalid);

assert.equal(historyLimit, 16 * 1024 * 1024);
assert.equal(deltaLimit, historyLimit + 8);
for (const bad of [Buffer.alloc(0), Buffer.alloc(historyLimit + 1)]) {
  assert.throws(() => encodeDelta(undefined, bad), invalid);
  assert.throws(() => decodeDelta(undefined, bad), invalid);
  assert.throws(() => encodeDelta(bad, a), invalid);
  assert.throws(() => encodeDelta(a, bad), invalid);
  assert.throws(() => decodeDelta(bad, words(1, 4096, 0, 0, 4096)), invalid);
}
assert.throws(() => decodeDelta(a, Buffer.alloc(deltaLimit + 1)), invalid);
const full = Buffer.alloc(historyLimit, 255);
assert.equal(roundTrip(a, full).length, deltaLimit);
assert.equal(roundTrip(full, full).length, 20);
assert.throws(() => decodeDelta(full, words(1, historyLimit + 1, 0, 0, historyLimit)), invalid);
console.log("Retained history deltas verified");
