// Four voters: two share the full style and two shorter styles merge.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, itemsOf, parse } from "./helpers.ts";
import { checkMixedUnits } from "./wire-mixed-units.ts";

const source = execFileSync(
  process.execPath,
  ["tests/generate-views.ts", "--fixed-vectors", "--mixed-units"],
  { maxBuffer: 1 << 20 },
);
assert.equal(
  hash("sha256", source),
  "48606ac8718b626a1b6e827cad9a627a70fe9139b009bf1b6ac27ef1d0bb0ca3",
);
const [pin, code, packet] = parseDefinitionLines(source.toString("utf8"));
assert(pin?.length === 32 && code?.length === 32 && packet);
checkMixedUnits(packet, code.toString("hex"));

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const expected = itemsOf(manifest["cases"])
  .map(fieldsOf)
  .find((c) => c["name"] === "mixed-units");
assert(expected && expected["report"]);
const result = runPublicVerifier(
  ".lake/build/bin/safevote",
  ["verify-open-tally", "test", pin.toString("hex"), code.toString("hex")],
  packet,
);
assert.ifError(result.error);
assert.equal(result.status, 0, result.stdout.toString());
assert.equal(result.stderr.length, 0, result.stderr.toString());
assert.deepEqual(parse(result.stdout.toString()), expected["report"]);
console.log(
  "Fixed-seed open tally verified both the distinct unit and the merged unit and matched both archived contest totals.",
);
