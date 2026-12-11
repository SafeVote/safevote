// Public inputs for tests/ZeroReport.lean. Sign fresh statements over the
// existing fixture's log prefixes. No signing key leaves this process.
import assert from "node:assert/strict";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256, treeHash } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";

const fields = definitionLines("tests/fixtures/closed.txt");
const code = item(fields, 2);
const prior = fields.slice(9, 16);
const signers = [fixtureKey(), fixtureKey()];
const kind = "zero-report";
const context = Buffer.from("sv2/mldsa65-p384/" + kind);
function bytes(values: Value[]) {
  const result = encode({ depth: 16, size: 1 << 20 }, values);
  assert(result.ok);
  return result.bytes;
}
function report(entries: Uint8Array[], size = BigInt(entries.length)) {
  const statement = [size, treeHash(entries)];
  const input = Buffer.concat([Buffer.from("sv2/id\0"), bytes([code, kind, 1n, statement])]);
  const signatures = signers.map((k, i) => [BigInt(i), k.sign(input, context).sig]);
  const body = bytes([...statement, signatures]);
  return [bytes([kind, 1n, 0n, sha256(input), sha256(body), [size]]), body];
}
// Even a skippable, unknown-version ballot header must prevent a zero report.
const disguised = bytes(["ballot-header", 2n, 0n, code, code, []]);
for (const field of [
  ...signers.flatMap((key) => [key.pk, fixtureKey(true).pk]),
  ...report([]),
  ...report(prior),
  ...report(fields.slice(9, 18)), // The first ballot is followed by a roll amendment.
  ...report(prior, 6n), // Right root for all seven entries, wrong signed size.
  disguised,
  ...report([disguised]),
])
  console.log(Buffer.from(field).toString("base64"));
