// Independent canonical CBOR and three-part record signatures for OpenCountRow.lean.
// Only public keys, signed data and negative controls leave this process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { fixtureKey } from "./sig/composite.ts";

const limits = { depth: 16, size: 1 << 20 };
function bytes(v: Value): Buffer {
  const encoded = encode(limits, v);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}
function list(v: Value): readonly Value[] {
  assert(Array.isArray(v));
  return v as readonly Value[];
}
const hash = (b: Uint8Array): Buffer => createHash("sha256").update(b).digest();
const record = "mldsa65-p384-slh192s";
const countContext = Buffer.from("sv2/" + record + "/count-row");
const code = hash(Buffer.from("SafeVote synthetic open count election"));
const registrar = fixtureKey(true);
const canvass = Array.from({ length: 3 }, () => ({ row: fixtureKey(), record: fixtureKey(true) }));
const template = decode(limits, item(definitionLines("tests/fixtures/revision.txt"), 0));
assert(template.ok);
const definition = list(template.value);
const roles = list(item(definition, 10));
const issuer = list(item(roles, 0)).with(1, [record, registrar.pk]);
const members = canvass.map((k) => [
  ["mldsa65-p384", k.row.pk],
  [record, k.record.pk],
]);
const pinned = bytes(definition.with(10, roles.with(0, issuer).with(4, [members, 2n])));

const projection: Value[] = ["city", "open"];
const totals = [5n, 3n];
const writes = [
  ["Ada", 2n],
  ["Zoë", 1n],
];
const certificate = [Buffer.from([4, 2])];
const prints = [
  ["audit-a", Buffer.from([7])],
  ["audit-b", Buffer.from([9])],
];
const fields: Value[] = [...projection, totals, writes, certificate, prints];
const message = (statement: Value[]): Buffer =>
  Buffer.concat([Buffer.from("sv2/id\0"), bytes([code, "count-row", 1n, statement])]);
const input = message(fields);
const first = Buffer.from(item(canvass, 0).record.sign(input, countContext).sig);
const last = Buffer.from(item(canvass, 2).record.sign(input, countContext).sig);
const signed: Value[] = [
  [0n, first],
  [2n, last],
];
const emit = (xs: Uint8Array[]) =>
  console.log(xs.map((x) => Buffer.from(x).toString("base64")).join("\t"));
function test(
  name: string,
  statement: Value[],
  signatures = signed,
  projectionFields = projection,
) {
  const body = bytes([...statement, signatures]);
  const entry = bytes([
    "count-row",
    1n,
    1n,
    hash(message(statement)),
    hash(body),
    projectionFields,
  ]);
  process.stdout.write(name + "\t");
  emit([entry, body]);
}
emit([pinned, hash(pinned), code]);
test("valid", fields);
test("wrong-role", fields, [
  [0n, first],
  [2n, registrar.sign(input, countContext).sig],
]);
test("wrong-domain", fields, [
  [0n, first],
  [2n, item(canvass, 2).record.sign(input, Buffer.from("sv2/" + record + "/close-row")).sig],
]);
test("below-threshold", fields, [[0n, first]]);
test("duplicate", fields, [
  [0n, first],
  [0n, first],
]);
test("out-of-order", fields, signed.toReversed());
test("unknown-signer", fields, [
  [0n, first],
  [3n, last],
]);
for (const [label, offset] of [
  ["ml-dsa", 0],
  ["p384", 3309],
  ["slh-dsa", 3405],
] as const) {
  const damaged = Buffer.from(last);
  damaged[offset] = damaged.readUInt8(offset) ^ 1;
  test(label, fields, [
    [0n, first],
    [2n, damaged],
  ]);
}
// Recompute both entry hashes after each edit, while retaining the original signatures.
test("totals", fields.with(2, [6n, 3n]));
test(
  "write-in",
  fields.with(3, [
    ["Ada", 3n],
    ["Zoë", 1n],
  ]),
);
test("certificate", fields.with(4, []));
test("fingerprints", fields.with(5, [["audit-a", Buffer.from([8])]]));
test("write-order", fields.with(3, writes.toReversed()));
test("print-order", fields.with(5, prints.toReversed()));
test("wrong-projection", fields, signed, ["city", "sum"]);
test("sum-layout", ["city", "sum", [], []], signed, ["city", "sum"]);
