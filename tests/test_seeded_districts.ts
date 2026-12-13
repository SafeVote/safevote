// Reproduce the Chapter 10 two-group sum election from the public signing seed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { districtContestTotals, districtsFixture } from "./districts-fixture.ts";
import { item, parse } from "./helpers.ts";
import { treeHash } from "./reference/log.ts";

const source = execFileSync(
  process.execPath,
  ["tests/generate-views.ts", "--fixed-vectors", "--districts"],
  { maxBuffer: 2 << 20 },
);
assert.equal(
  hash("sha256", source),
  "74a824985786681e8293d6727a9dac1b8b2e11078be0e3c8079d2d8352098186",
);
const text = source.toString("utf8");
const f = districtsFixture(text);
assert.equal(f.pin, "2a8e74c6fe444b5265a8cab36e2e887491507c10a1b4adbdb2f790def330be19");
assert.equal(f.election, "622d47b2ff1c221487abe14d64bc2ac0792867f0b012d577762c291529a3b095");
assert.equal(
  hash("sha256", f.valid),
  "5f5a232fd52a5e2bd90dd43155b63d70f53994516e4f3f5f38713de0716b3e6c",
);
const args = ["verify-tally", "test", f.pin, f.election];
const fields = parseDefinitionLines(text);
const entries = fields.slice(9, 20);
const root = (rows: Buffer[]) => Buffer.from(treeHash(rows)).toString("hex");
function verify(packet: Buffer, status: number): string {
  const result = runPublicVerifier(".lake/build/bin/safevote", args, packet, 1 << 20);
  assert.ifError(result.error);
  assert.equal(result.stderr.length, 0, result.stderr.toString());
  assert.equal(result.status, status, result.stdout.toString());
  return result.stdout.toString();
}

assert.notDeepEqual(f.valid, f.freshWitness);
for (const [packet, voting, canvass, firstCount, secondCount, order] of [
  [f.valid, 38, 40, 44, 46, "city-first"],
  [f.freshWitness, 38, 40, 44, 46, "city-first"],
  [f.reordered, 38, 40, 48, 50, "library-first"],
  [f.alternateVoting, 65, 67, 69, 71, "city-first"],
] as const) {
  const prior = [...entries, item(fields, voting)];
  const full = [
    ...prior,
    item(fields, canvass),
    item(fields, firstCount),
    item(fields, secondCount),
  ];
  assert.deepEqual(parse(verify(packet, 0)), {
    root: root(full),
    size: 15,
    canvassRoot: root(prior),
    counted: 2,
    votingUnknown: [],
    canvassUnknown: [],
    contests: districtContestTotals(order),
  });
}
for (const [label, packet, code] of f.refusals) {
  assert.equal(verify(packet, 1), "refuse " + code + "\n", label);
}
console.log(
  "Reproduced both district totals across four signed records and checked all four refusal cases.",
);
