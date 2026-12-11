// Check the signed public fixtures through the executable, then exercise
// the same reply checks used by the browser with deliberately bad replies.
import assert from "node:assert/strict";
import { verifyOpening } from "../clients/typescript/safevote.ts";
import {
  MAX_OPENING_RESPONSE_BYTES,
  openingResponse,
  openingShape,
} from "../clients/typescript/opening-response.ts";
import { openingFixture } from "./opening-fixture.ts";

const f = openingFixture();
const executable = ".lake/build/bin/safevote";
const verify = (bytes: Uint8Array) =>
  Buffer.from(verifyOpening(executable, "test", f.pin, f.code, bytes)).toString();
const full = {
  root: f.fullRoot,
  size: 10,
  guardians: [1, 2],
  threshold: 2,
  quorum: true,
  zeroReports: [{ position: 8, size: 8 }],
};
const empty = {
  ...full,
  root: f.emptyRoot,
  size: 7,
  guardians: [],
  quorum: false,
  zeroReports: [],
};
const partial = { ...empty, root: f.partialRoot, size: 8, guardians: [1] };
const packet = Buffer.concat([Buffer.of(42), f.full]).subarray(1);
const shape = openingShape(packet);
assert.deepEqual(shape, { size: 10, count: 3 });
const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj));
const valid = encode(full);
const refusal = Buffer.from("refuse row.missing");
const invalid = { message: "invalid-opening-response" };
assert.equal(openingResponse(valid, shape, 0), valid);
assert.equal(openingResponse(refusal, shape, 1), refusal);
assert.equal(openingResponse(refusal, openingShape(Buffer.alloc(0))), refusal);
assert.throws(() => openingResponse(refusal, shape, 0), invalid);
for (const status of [1, 2, null])
  assert.throws(() => openingResponse(valid, shape, status), invalid);
// Guardian IDs follow log order, not numerical order. A zero report may
// cover a prefix shorter than its position in the log.
for (const reply of [
  { ...full, guardians: [64, 1], zeroReports: [{ position: 8, size: 6 }] },
  {
    ...full,
    guardians: [5],
    threshold: 64,
    quorum: false,
    zeroReports: [
      { position: 0, size: 0 },
      { position: 9, size: 4 },
    ],
  },
]) {
  const bytes = encode(reply);
  assert.equal(openingResponse(bytes, shape), bytes);
}
for (const patch of [
  { root: f.fullRoot.toUpperCase() },
  { root: "00" },
  { size: 9 },
  { size: "10" },
  { guardians: [1, 1] },
  { guardians: [0, 1] },
  { guardians: [1, 65] },
  { guardians: [1, 1.5] },
  { guardians: [1, "2"] },
  { guardians: [1], quorum: false },
  { guardians: null },
  { threshold: 1 },
  { threshold: 65, quorum: false },
  { threshold: 2.1, quorum: false },
  { threshold: 3 },
  { quorum: false },
  { quorum: 1 },
  { quorum: undefined },
  { zeroReports: [] },
  { zeroReports: [8] },
  { zeroReports: [{ position: 8 }] },
  { zeroReports: [{ position: 8, size: 9 }] },
  { zeroReports: [{ position: 10, size: 8 }] },
  { zeroReports: [{ position: 8, size: -1 }] },
  { zeroReports: [{ position: 8, size: 7.5 }] },
  { zeroReports: [{ position: 8.5, size: 8 }] },
  { extra: true },
  ...[7, 8].map((position) => ({
    guardians: [1],
    quorum: false,
    zeroReports: [...full.zeroReports, { position, size: 5 }],
  })),
])
  assert.throws(() => openingResponse(encode({ ...full, ...patch }), shape), invalid);
for (const bad of [
  null,
  valid.toString(),
  Buffer.of(255),
  Buffer.alloc(0),
  Buffer.from("{"),
  Buffer.from("null"),
  Buffer.from("refuse invalid code"),
  Buffer.concat([valid, Buffer.of(10)]),
  Buffer.concat([valid, Buffer.alloc(MAX_OPENING_RESPONSE_BYTES, 32)]),
])
  assert.throws(() => openingResponse(bad, shape), invalid);
for (const wrong of [
  f.missing,
  f.extra,
  f.empty,
  f.admissions,
  packet.subarray(0, -1),
  Buffer.concat([packet, Buffer.of(0)]),
])
  assert.throws(() => openingResponse(valid, openingShape(wrong)), invalid);
for (const [offset, n] of [
  [0, 0],
  [4, 129],
  [8, 0xffffffff],
  [12, 0],
  [12 + f.admissions.length, 0xffffffff],
] as const) {
  const changed = Buffer.from(packet);
  changed.writeUInt32BE(n, offset);
  assert.throws(() => openingResponse(valid, openingShape(changed)), invalid);
}

assert.throws(() => verify(new Uint8Array(16777217)), RangeError);
assert.throws(
  () => verifyOpening(executable, "test", f.pin.subarray(1), f.code, packet),
  RangeError,
);
assert.throws(
  () => verifyOpening(executable, "test", f.pin, f.code.subarray(1), packet),
  RangeError,
);
assert.deepEqual(JSON.parse(verify(packet)), full);
assert.deepEqual(JSON.parse(verify(f.empty)), empty);
assert.deepEqual(JSON.parse(verify(f.partial)), partial);
for (const [input, reason] of [
  [f.missing, "row.missing"],
  [f.extra, "encoding.shape"],
  [f.swapped, "row.body-digest"],
  [f.wrongNote, "log.root"],
  [f.admissions, "invalid-wire"],
  [packet.subarray(0, -1), "invalid-wire"],
] as const)
  assert.equal(verify(input), "refuse " + reason);
console.log("Opening client checked witnessed histories, quorum and malformed replies.");
