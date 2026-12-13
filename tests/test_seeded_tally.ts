// One deterministic signing run produces all thirteen ordinary SVT1 histories.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";
import { checkSeededEarly } from "./test_seeded_early.ts";
import { tallyFixture } from "./tally-fixture.ts";

const source = execFileSync(
  process.execPath,
  ["tests/generate-views.ts", "--fixed-vectors", "--tally"],
  {
    maxBuffer: 2 << 20,
  },
);
assert.equal(
  hash("sha256", source),
  "df8d897afda0e7e8f92537c18eff3674d9e68288a8c3f724ff8b2c98cd2cc074",
);
const fixture = tallyFixture(source.toString("utf8"));
assert.equal(fixture.pin, "8ad2fa4f07e604647d13ee79bbe46795cdf78ee52fc7e402f20843b273d45026");
assert.equal(fixture.election, "5deae7bbba448c37d1d30c9f8798a623094a092986e5e666a1f2466bc1755ff2");
// Independent RFC 9162 roots of the emitted entry bytes through each close.
const roots = new Map([
  [
    102,
    {
      canvassRoot: "343e07378b79c711e2e6dbabfe0f3f448749b38d3f7627ad92f8ffc74f36ad82",
      root: "fe7d5020be830347b0eed7c9994ac318c78589792c5d5a40881818087a961dc7",
    },
  ],
  [
    140,
    {
      canvassRoot: "b212cdc6be4ffbe1123e36dd9dafc4642f9402f50e2fe2ae54beff0f7671fd95",
      root: "73ce344ef82d858db35f086ec59e0f6930bf1a33fe7488fcd7c4573551643a80",
    },
  ],
]);

const manifest = fieldsOf(parse(readFileSync("tests/fixtures/wire-tallies.json", "utf8")));
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
const packets = new Map(fixture.cases);
packets.set(95, fixture.missingCount);
assert.deepEqual(new Set(cases.map((c) => c["checkpointField"])), new Set(packets.keys()));
for (const c of cases) {
  const index = c["checkpointField"];
  assert(typeof index === "number");
  const packet = packets.get(index);
  assert(packet);
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-tally", "test", fixture.pin, fixture.election],
    packet,
  );
  if (result.error) throw result.error;
  assert.equal(result.stderr.length, 0, result.stderr.toString());
  const pin = roots.get(index);
  if (pin) {
    assert.equal(result.status, 0, result.stdout.toString());
    assert.deepEqual(parse(result.stdout.toString()), { ...fieldsOf(c["report"]), ...pin });
  } else {
    assert.equal(result.status, 1, textOf(c["selector"]));
    assert.equal(
      result.stdout.toString(),
      `refuse ${textOf(c["refusal"])}\n`,
      textOf(c["selector"]),
    );
  }
}
console.log(
  "Fixed-seed ordinary tally reproduced both counts and all eleven signed refusal cases.",
);

checkSeededEarly(source.toString("utf8"));
