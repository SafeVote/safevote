// Reproduce the complete public stream, then replay both signed SVU1 packets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";

const source = execFileSync(
  process.execPath,
  ["tests/generate-views.ts", "--fixed-vectors", "--open-unit-write-in", "good"],
  { maxBuffer: 2 << 20 },
);
assert.equal(
  hash("sha256", source),
  "5538c7a40bc07e121310c15c095db27fc27a8b6fd86cdc27d084124fde63c298",
);
const fields = parseDefinitionLines(source.toString("ascii"));
assert.equal(fields.length, 4);
const command = [
  "verify-open-tally",
  "test",
  item(fields, 0).toString("hex"),
  item(fields, 1).toString("hex"),
];
const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
for (const [index, name] of ["write-in", "renamed-write-in"].entries()) {
  const expected = cases.find((c) => c["name"] === name);
  assert(expected, name);
  const packet = item(fields, index + 2);
  const result = runPublicVerifier(".lake/build/bin/safevote", command, packet);
  assert.ifError(result.error);
  assert.equal(result.stderr.length, 0, result.stderr.toString());
  const output = result.stdout.toString();
  if (name === "write-in") {
    assert.equal(result.status, 0, output);
    assert.deepEqual(parse(output), fieldsOf(expected["report"]));
  } else {
    assert.equal(result.status, 1, output);
    assert.equal(output, `refuse ${textOf(expected["refusal"])}\n`);
  }
}
console.log("Fixed-seed write-in counted one vote for A and refused the signed replacement name.");
