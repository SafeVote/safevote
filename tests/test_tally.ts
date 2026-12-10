import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { treeHash } from "../engine/log.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { item } from "./helpers.ts";
import { tallyFixture } from "./tally-fixture.ts";

const fixture = tallyFixture();
const { pin, election } = fixture;
const args = ["test", pin, election];
const fields = readFileSync("tests/fixtures/tally.txt", "utf8").trim().split(/\r?\n/);
const raw = (index: number) => Buffer.from(item(fields, index), "base64");
function run(input: Buffer, status: number, parameters = args): string {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-tally", ...parameters],
    input,
  );
  if (child.error) throw child.error;
  const output = child.stdout.toString();
  assert.equal(child.status, status, child.stderr.toString() + output);
  assert.match(output, /^[^\r\n]+\n$/);
  return output.slice(0, -1);
}
const reasons = new Map<number, string>([
  [105, "tally.combine"],
  [108, "proof.share"],
  [111, "proof.share"],
  [114, "tally.quorum"],
  [117, "row.signature"],
  [120, "log.fingerprint"],
  [123, "tally.rows"],
  [126, "tally.quorum"],
  [129, "tally.range"],
  [132, "tally.range"],
]);
for (const [index, input] of fixture.cases) {
  if (index !== 102 && index !== 140) {
    const reason = reasons.get(index);
    assert(reason);
    assert.equal(run(input, 1), "refuse " + reason);
    continue;
  }
  const empty = index === 140;
  const prior = [...Array.from({ length: 11 }, (_, i) => i + 9), 38, ...(empty ? [41, 136] : [])];
  const final = [...prior, empty ? 138 : 96, index + 1];
  const groups = empty
    ? []
    : [{ cells: [{ unit: "ward", category: "voter" }], ballots: 2, totals: [1, 1] }];
  assert.deepEqual(JSON.parse(run(input, 0)), {
    root: Buffer.from(treeHash(final.map(raw))).toString("hex"),
    size: final.length,
    canvassRoot: Buffer.from(treeHash(prior.map(raw))).toString("hex"),
    counted: empty ? 0 : 2,
    votingUnknown: [],
    canvassUnknown: [],
    contests: [{ id: "city", unknown: [], groups }],
  });
}
for (const [label, input, reason] of fixture.refusals)
  assert.equal(run(input, 1), "refuse " + reason, label);
assert.equal(run(Buffer.alloc(16 * 1024 * 1024 + 1), 1), "refuse limits.exceeded");
assert.equal(run(fixture.valid, 1, ["live", pin, election]), "refuse definition.invalid");
assert.equal(run(fixture.valid, 1, ["test", election, election]), "refuse row.body-digest");
assert.equal(run(fixture.valid, 1, ["test", pin, pin]), "refuse lock.code");
assert.equal(run(Buffer.alloc(0), 1, ["test", pin.slice(2), election]), "refuse invalid-arguments");
assert.equal(run(Buffer.alloc(0), 1, ["other", pin, election]), "refuse invalid-arguments");
console.log(
  "Tally CLI matched both roots and totals and rejected altered evidence, pins and framing.",
);

// The two published orders are alternatives, not extensions of one another.
// Derive their roots from the original entries rather than either signed note.
const districts = districtsFixture();
const trusted = ["test", districts.pin, districts.election];
const entries = readFileSync("tests/fixtures/districts.txt", "utf8").trim().split(/\r?\n/);
const prior = [...Array.from({ length: 11 }, (_, i) => i + 9), 38];
const rootOf = (indices: number[]) =>
  Buffer.from(treeHash(indices.map((i) => Buffer.from(item(entries, i), "base64")))).toString(
    "hex",
  );
const group = (unit: string, totals: number[]) => ({
  cells: [{ unit, category: "voter" }],
  ballots: 1,
  totals,
});
const city = { id: "city", unknown: [], groups: [group("ward", [0, 1]), group("annex", [1, 0])] };
const library = { id: "library", unknown: [], groups: [group("ward", [1, 0])] };
for (const [input, suffix, contests] of [
  [districts.valid, [44, 46], [city, library]],
  [districts.reordered, [48, 50], [library, city]],
] as const) {
  const final = [...prior, 40, ...suffix];
  assert.deepEqual(JSON.parse(run(input, 0, trusted)), {
    root: rootOf(final),
    size: final.length,
    canvassRoot: rootOf(prior),
    counted: 2,
    votingUnknown: [],
    canvassUnknown: [],
    contests,
  });
}
for (const [label, packet, reason] of districts.refusals)
  assert.equal(run(packet, 1, trusted), "refuse " + reason, label);
console.log(
  "Both contest orders matched the signed district election. Cross-group and history substitutions refused.",
);
