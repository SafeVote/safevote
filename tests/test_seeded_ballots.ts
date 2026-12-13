// Two eligible voters in the same witnessed election have different signed
// contest lists. West's negative retains its own style, key and sealed city part.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { ask, request } from "./sig/harness.ts";

const source = execFileSync(
  process.execPath,
  ["tests/generate-views.ts", "--fixed-vectors", "--handoff-districts", "--other-style"],
  { maxBuffer: 1 << 20 },
);
assert.equal(
  hash("sha256", source),
  "fcdf9863b895a9a952928c40c986da48a2d6023f53f082e6eb4e39c0dc042847",
);
const fields = parseDefinitionLines(source.toString());
assert.equal(fields.length, 14);
const field = (i: number) => item(fields, i);
function array(bytes: Buffer): readonly Value[] {
  const value = decode({ depth: 16, size: 1 << 20 }, bytes);
  assert(value.ok && Array.isArray(value.value));
  return value.value as readonly Value[];
}
function blob(v: Value): Buffer {
  assert(v instanceof Uint8Array);
  return Buffer.from(v);
}
const pins = ["test", field(0).toString("hex"), field(1).toString("hex")];
function check(
  entry: Buffer,
  body: Buffer,
  credential: Buffer,
  parts: Buffer[],
  expected?: string,
) {
  const input = Buffer.concat([
    frame(field(2)),
    Buffer.from("SVB1"),
    frame(entry),
    frame(body),
    frame(credential),
    Buffer.of(0, 0, 0, parts.length),
    ...parts.map((p) => frame(p)),
  ]);
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["check-submission", ...pins],
    input,
  );
  assert.ifError(result.error);
  assert.equal(result.stderr.length, 0);
  assert.equal(result.status, expected ? 1 : 0, result.stdout.toString());
  if (expected) assert.equal(result.stdout.toString(), "refuse " + expected + "\n");
  else {
    const report = fieldsOf(parse(result.stdout.toString()));
    assert.equal(report["position"], 7);
    assert.equal(report["revision"], 1);
    assert.equal(report["tracker"], blob(item(array(entry), 3)).toString("hex"));
  }
}
const west = array(field(6)),
  east = array(field(10)),
  wrong = array(field(13));
assert.equal(west[4], "west");
assert.equal(east[4], "east");
assert.deepEqual(west.slice(0, 5), wrong.slice(0, 5));
assert.deepEqual(
  cbor(item(west, 5)),
  cbor([
    ["city", sha(field(7))],
    ["library", sha(field(8))],
  ]),
);
assert.deepEqual(cbor(item(east, 5)), cbor([["city", sha(field(11))]]));
assert.deepEqual(cbor(item(wrong, 5)), cbor([["city", sha(field(7))]]));
// Style can be refused before signature verification. Authenticate the
// changed header independently under the same West key as the positive.
const message = Buffer.concat([
  Buffer.from("sv2/id\0"),
  cbor([field(1), "ballot-header", 1n, wrong.slice(0, -1)]),
]);
const entry = array(field(12));
assert.deepEqual(blob(item(entry, 3)), sha(message));
assert.deepEqual(blob(item(entry, 4)), sha(field(13)));
assert.deepEqual(
  await ask([
    request({
      type: "composite:mldsa65-ecdsa-p384-sha512",
      pk: blob(item(array(field(3)), 1)),
      M: message,
      sig: blob(item(wrong, -1)),
      ctx: Buffer.from("sv2/mldsa65-p384/ballot-header"),
    }),
  ]),
  ["1"],
);
check(field(5), field(6), field(3), [field(7), field(8)]);
check(field(9), field(10), field(4), [field(11)]);
check(field(12), field(13), field(3), [field(7)], "ballot.style");

const forged = Buffer.from(field(6));
forged.writeUInt8(forged.readUInt8(forged.length - 1) ^ 1, forged.length - 1);
check(
  cbor(array(field(5)).with(4, sha(forged))),
  forged,
  field(3),
  [field(7), field(8)],
  "ballot.signature",
);
check(field(5), field(6), field(3), [field(11), field(8)], "ballot.part");
console.log(
  "West and East ballots accepted; the other contest list, forged signature and altered part were refused.",
);
