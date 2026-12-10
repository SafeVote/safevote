// Only public evidence and test signatures enter the Lean driver.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { checkSigningInput } from "./signing-input.ts";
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
const { review, credential, signature, code } = draftFixture();
const input = review.subarray(36);
const voterKey = item(array(credential), 1);
assert(voterKey instanceof Uint8Array);
const voter = createTestSigner("row");
const scope = code.toString("hex");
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
const recordCode = item(fields, 2);
const recordScope = recordCode.toString("hex");
const statement = array(item(fields, 97)).slice(0, -1);
const body = encode(limits, [recordCode, "close-row", 1n, statement]);
assert(body.ok);
const close = Buffer.concat([Buffer.from("sv2/id\0"), body.bytes]);
const office = createTestSigner("record");
const record: Signed = {
  type: "composite-slh:mldsa65-ecdsa-p384-sha512:slh-dsa-sha2-192s",
  pk: office.publicKey,
  M: close,
  sig: office.sign("close-row", close, recordScope),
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

// These two roles have archived signed rows but no local authority port.
// Reconstruct the signed statement without the member or signature pair,
// then check its row ID before comparing every component input with Node.
for (const [file, entry, index, kind, role, otherRole] of [
  ["closed", 39, 44, "row", "decision", "ballot-header"],
  ["definition-amend", 5, 6, "record", "definition-amend", "close-row"],
] as const) {
  const fixture = definitionLines(`tests/fixtures/${file}.txt`);
  const election = item(fixture, 2);
  const [tag, version, , id] = array(item(fixture, entry));
  assert(tag === role && version === 1n && id instanceof Uint8Array);
  const envelope = encode(limits, [
    election,
    role,
    version,
    array(item(fixture, index)).slice(0, -1),
  ]);
  assert(envelope.ok);
  const message = Buffer.concat([Buffer.from("sv2/id\0"), envelope.bytes]);
  assert(createHash("sha256").update(message).digest().equals(id));

  const suite = kind === "row" ? "mldsa65-p384" : "mldsa65-p384-slh192s";
  const pin = election.toString("hex");
  checkSigningInput(kind, role, pin, message, { context: `sv2/${suite}/${role}` });
  checkSigningInput(kind, role, item(fixture, 1).toString("hex"), message, "refuse signing.input");
  checkSigningInput(kind, otherRole, pin, message, "refuse signing.input");
  checkSigningInput(kind === "row" ? "record" : "row", role, pin, message, "refuse signing.role");
}

// Supply an otherwise valid envelope so a role refusal cannot be masked
// by malformed input or by a mismatch between the request and the row.
assert.throws(() => voter.sign("close-row", close, recordScope), /role/);
for (const type of ["checkpoint", "source", "ballot-header\0", "unknown"])
  assert.throws(() => voter.sign(type, input, scope), /role/);
assert.throws(() => office.sign("ballot-header", input, scope), /role/);
assert.throws(() => voter.sign("decision", input, scope), /input/);
assert.throws(() => office.sign("count-row", close, recordScope), /input/);
assert.throws(() => voter.sign("ballot-header", input), /input/);
assert.throws(() => office.sign("close-row", close), /input/);
for (const wrong of [
  corrupt(code, 0).toString("hex"),
  scope.slice(2),
  scope.toUpperCase(),
  "g".repeat(64),
  "",
])
  assert.throws(() => voter.sign("ballot-header", input, wrong), /input/);
assert.throws(
  () => office.sign("close-row", close, corrupt(recordCode, 0).toString("hex")),
  /input/,
);

// Keep the whole signing prefix intact. Encode the six-element statement
// with a redundant length byte instead of the canonical single byte.
const at = input.indexOf("ballot-header") + "ballot-header".length + 1;
assert.equal(input[at], 0x86);
const noncanonical = Buffer.concat([
  input.subarray(0, at),
  Buffer.of(0x98, 6),
  input.subarray(at + 1),
]);
for (const malformed of [
  Buffer.concat([input, Buffer.of(0)]),
  input.subarray(0, -1),
  noncanonical,
  Buffer.concat([input.subarray(0, at), Buffer.of(0x80)]), // canonical, wrong statement shape
  review,
  corrupt(input, 0),
  input.subarray(0, 36),
  Buffer.alloc((16 << 20) + 1),
])
  assert.throws(() => voter.sign("ballot-header", malformed, scope), /input/);
for (const malformed of [Buffer.concat([close, Buffer.of(0)]), close.subarray(0, -1)])
  assert.throws(() => office.sign("close-row", malformed, recordScope), /input/);

// A legitimate enrollment transcript has a separate context and carries
// its own pins. Neither a log row nor a record key can stand in for it.
const enrollment = encode(limits, [
  "sv2/test-enrollment/v2",
  Buffer.alloc(32, 1),
  Buffer.alloc(32, 2),
  code,
  Buffer.alloc(32, 3),
  0n,
  [voter.publicKey, ...Array.from({ length: 3 }, () => createTestSigner("row").publicKey)],
]);
assert(enrollment.ok);
const transcript = enrollment.bytes;
assert.equal(voter.sign("enrollment", transcript).length, row.sig.length);
assert.throws(() => office.sign("enrollment", transcript), /role/);
assert.throws(() => voter.sign("enrollment", transcript, scope), /input/);
assert.throws(() => voter.sign("ballot-header", transcript, scope), /input/);
for (const malformed of [
  input,
  Buffer.alloc(0),
  Buffer.alloc(8501),
  Buffer.concat([Buffer.of(0x98, 7), transcript.subarray(1)]), // nonminimal array length
  transcript.subarray(0, -1),
  Buffer.concat([transcript, Buffer.of(0)]),
])
  assert.throws(() => voter.sign("enrollment", malformed), /input/);
// @ts-expect-error Reject invalid roles even from callers without TypeScript.
assert.throws(() => createTestSigner("live"), /kind/);
console.log(
  "Lean verified fresh synthetic ballot and record signatures and refused changed domains and components.",
);
