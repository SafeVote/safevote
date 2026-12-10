// Only public evidence and test signatures enter the Lean driver.
import assert from "node:assert/strict";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { ask, request, type Signed } from "./sig/harness.ts";

const limits = { depth: 16, size: 1 << 20 };
const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
function array(raw: Buffer): readonly Value[] {
  const value = decode(limits, raw);
  assert(value.ok && isArray(value.value));
  return value.value;
}
function corrupt(bytes: Uint8Array, index: number): Buffer {
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(index) ^ 1, index);
  return changed;
}

// SVP1 is the expected Lean review frame. The tracker and marker are
// not part of the signing input. The fixture's own archived signature
// must verify over exactly the same bytes as the new test signature.
const { review, credential, signature } = draftFixture();
const input = review.subarray(36);
const voterKey = item(array(credential), 1);
assert(voterKey instanceof Uint8Array);
const voter = createTestSigner("row");
const scope = input.subarray(10, 42).toString("hex");
assert.throws(
  () => voter.sign("ballot-header", corrupt(input, 10), scope),
  /Invalid test signing input/,
);
const row: Signed = {
  type: "composite:mldsa65-ecdsa-p384-sha512",
  pk: voter.publicKey,
  M: input,
  sig: voter.sign("ballot-header", input, scope),
  ctx: Buffer.from("sv2/mldsa65-p384/ballot-header"),
};
assert.equal(row.pk.length, 2049);
assert.equal(row.sig.length, 3405);
voter.publicKey.fill(0);
assert.deepEqual(voter.publicKey, row.pk);
assert(!voter.publicKey.equals(createTestSigner("row").publicKey));

// The signed statement of the fixture's canvass close omits the quorum.
const fields = definitionLines("tests/fixtures/tally.txt");
const statement = array(item(fields, 97)).slice(0, -1);
const body = encode(limits, [item(fields, 2), "close-row", 1n, statement]);
assert(body.ok);
const close = Buffer.concat([Buffer.from("sv2/id\0"), body.bytes]);
const office = createTestSigner("record");
const record: Signed = {
  type: "composite-slh:mldsa65-ecdsa-p384-sha512:slh-dsa-sha2-192s",
  pk: office.publicKey,
  M: close,
  sig: office.sign("close-row", close),
  ctx: Buffer.from("sv2/mldsa65-p384-slh192s/close-row"),
  second: Buffer.from("mldsa65-p384-slh192s"),
};
assert.equal(record.pk.length, 2097);
assert.equal(record.sig.length, 19629);
const cases: Signed[] = [
  { ...row, pk: voterKey, sig: signature },
  row,
  record,
  { ...row, sig: signature },
  { ...row, M: review },
  { ...row, ctx: Buffer.from("sv2/mldsa65-p384/decision") },
  { ...record, ctx: Buffer.from("sv2/mldsa65-p384-slh192s/count-row") },
  { ...record, second: Buffer.from("wrong") },
  { ...record, M: corrupt(close, close.length - 1) },
];
for (const at of [0, 3309, 3405]) cases.push({ ...record, sig: corrupt(record.sig, at) });
assert.deepEqual(
  await ask(cases.map(request)),
  cases.map((_, i) => (i < 3 ? "1" : "0")),
);

for (const type of ["close-row", "checkpoint", "source", "ballot-header\0", "unknown"])
  assert.throws(() => voter.sign(type, close), /role/);
assert.throws(() => office.sign("ballot-header", input), /role/);
assert.throws(() => voter.sign("decision", input), /input/);
assert.throws(() => office.sign("count-row", close), /input/);
for (const malformed of [
  review,
  corrupt(input, 0),
  input.subarray(0, 36),
  Buffer.alloc((16 << 20) + 1),
])
  assert.throws(() => voter.sign("ballot-header", malformed), /input/);
// @ts-expect-error Reject invalid roles even from callers without TypeScript.
assert.throws(() => createTestSigner("live"), /kind/);
console.log(
  "Lean verified fresh synthetic ballot and record signatures and refused changed domains and components.",
);
