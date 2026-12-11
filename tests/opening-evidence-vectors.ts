// Isolate the opening scan. Keep the fresh ceremony's election code and
// guardian signatures, and supply a separate test canvass for zero reports.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256, treeHash } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";

const fields = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-ceremony.ts", "--readiness"], {
    encoding: "utf8",
  }),
);
assert.equal(fields.length, 48);
const code = item(fields, 29);
const ceremony = fields.slice(4, 16);
const one = item(fields, 30);
const signer = fixtureKey();
const kind = "zero-report";
const context = Buffer.from("sv2/mldsa65-p384/" + kind);
function bytes(values: Value[]) {
  const result = encode({ depth: 16, size: 1 << 20 }, values);
  assert(result.ok);
  return result.bytes;
}
function report(entries: Uint8Array[]) {
  const size = BigInt(entries.length);
  const statement = [size, treeHash(entries)];
  const input = Buffer.concat([Buffer.from("sv2/id\0"), bytes([code, kind, 1n, statement])]);
  const signatures = [[0n, signer.sign(input, context).sig]];
  const body = bytes([...statement, signatures]);
  return [bytes([kind, 1n, 0n, sha256(input), sha256(body), [size]]), body];
}
const early = report(ceremony);
const prior = [...ceremony, item(early, 0), one];
const ballot = bytes(["ballot-header", 2n, 0n, code, code, []]);
for (const field of [
  ...fields.slice(0, 2),
  code,
  signer.pk,
  fixtureKey(true).pk,
  ...ceremony,
  ...fields.slice(30, 34), // Guardians one and two.
  ...fields.slice(36, 40), // Another proof by one, then one's statement with the wrong signature.
  ...early,
  ...report(prior),
  ballot,
  ...report([...prior, ballot]),
  ...Array.from({ length: 5 }, (_, i) => report(ceremony.slice(0, i))).flat(),
])
  console.log(Buffer.from(field).toString("base64"));
