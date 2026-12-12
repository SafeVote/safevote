import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { treeHash } from "./reference/log.ts";
import { districtsFixture, districtContestTotals } from "./districts-fixture.ts";
import { replayTallies } from "./test_wire_tallies.ts";
import { replayDistricts } from "./test_wire_districts.ts";
import { item } from "./helpers.ts";
import { frameElection, tallyFixture } from "./tally-fixture.ts";

const fixture = tallyFixture();
const { pin, election } = fixture;
const args = ["test", pin, election];
const fields = readFileSync("tests/fixtures/tally.txt", "utf8").trim().split(/\r?\n/);
const raw = (index: number) => Buffer.from(item(fields, index), "base64");
function run(input: Buffer, status: number, parameters = args, command = "verify-tally"): string {
  const child = runPublicVerifier(".lake/build/bin/safevote", [command, ...parameters], input);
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
const replies = replayTallies();
for (const [index] of fixture.cases) {
  const output = replies.get(index);
  assert(output);
  if (index !== 102 && index !== 140) {
    const reason = reasons.get(index);
    assert(reason);
    assert.equal(output, "refuse " + reason);
    continue;
  }
  const empty = index === 140;
  const prior = [...Array.from({ length: 11 }, (_, i) => i + 9), 38, ...(empty ? [41, 136] : [])];
  const final = [...prior, empty ? 138 : 96, index + 1];
  const groups = empty
    ? []
    : [{ cells: [{ unit: "ward", category: "voter" }], ballots: 2, totals: [1, 1] }];
  assert.deepEqual(JSON.parse(output), {
    root: Buffer.from(treeHash(final.map(raw))).toString("hex"),
    size: final.length,
    canvassRoot: Buffer.from(treeHash(prior.map(raw))).toString("hex"),
    counted: empty ? 0 : 2,
    votingUnknown: [],
    canvassUnknown: [],
    contests: [{ id: "city", unknown: [], groups }],
  });
}
// Move the first share and the first commitment together with their signed
// bodies. Both are registered, and neither ID is duplicated.
const swap = new Map([
  [9, 11],
  [11, 9],
  [20, 22],
  [22, 20],
]);
const wrongCeremony = frameElection((i) => raw(swap.get(i) ?? i), {
  canvass: 95,
  checkpoint: 102,
  end: [38, 96],
  bodies: [43, 97],
  counts: [103, 104],
});
assert.equal(run(wrongCeremony, 1), "refuse ceremony.incomplete");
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

// Fresh witnesses sign the exact bytes of the compound-fault records.
execFileSync(process.execPath, ["tests/generate-views.ts", "--refusal-sections"], {
  stdio: "inherit",
});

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
for (const [report, suffix, contests] of [
  [replayDistricts(), [44, 46], districtContestTotals("city-first")],
  [
    JSON.parse(run(districts.reordered, 0, trusted)),
    [48, 50],
    districtContestTotals("library-first"),
  ],
] as const) {
  const final = [...prior, 40, ...suffix];
  assert.deepEqual(report, {
    root: rootOf(final),
    size: final.length,
    canvassRoot: rootOf(prior),
    counted: 2,
    votingUnknown: [],
    canvassUnknown: [],
    contests,
  });
}
console.log(
  "Both contest orders matched the signed district election. Cross-group and history substitutions refused.",
);

function pair(left: Buffer, right: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(left.length);
  return Buffer.concat([length, left, right]);
}
function agree(bytes: Buffer, status = 1, parameters = args): string {
  return run(bytes, status, parameters, "verify-agreement");
}
const originalRoot = Buffer.from(
  treeHash([...Array.from({ length: 11 }, (_, i) => i + 9), 38, 96, 103].map(raw)),
).toString("hex");
assert.equal(agree(pair(fixture.valid, fixture.valid), 0), `agreed ${originalRoot} 14`);
assert.equal(
  agree(pair(districts.valid, districts.valid), 0, trusted),
  `agreed ${rootOf([...prior, 40, 44, 46])} 15`,
);
const alternatePrefix = [...prior.slice(0, -1), 65];
assert.deepEqual(JSON.parse(run(districts.alternateVoting, 0, trusted)), {
  root: rootOf([...alternatePrefix, 67, 69, 71]),
  size: 15,
  canvassRoot: rootOf(alternatePrefix),
  counted: 2,
  votingUnknown: [],
  canvassUnknown: [],
  contests: districtContestTotals("city-first"),
});
assert.notDeepEqual(districts.valid, districts.freshWitness);
for (const [left, right] of [
  [districts.valid, districts.freshWitness],
  [districts.freshWitness, districts.valid],
] as const)
  assert.equal(agree(pair(left, right), 0, trusted), `agreed ${rootOf([...prior, 40, 44, 46])} 15`);
const damaged = Buffer.from(districts.freshWitness);
const note = Buffer.from(item(entries, 74), "base64");
const start = damaged.indexOf(note);
assert(start >= 0);
const offset = start + note.length - 8;
damaged[offset] = damaged[offset] === 65 ? 66 : 65;
assert.equal(agree(pair(districts.valid, damaged), 1, trusted), "refuse log.signature");
for (const [left, right, parameters, reason] of [
  [districts.valid, districts.alternateVoting, trusted, "log.voting-conflict"],
  [fixture.valid, fixture.empty, args, "log.canvass-conflict"],
  [districts.valid, districts.reordered, trusted, "log.tally-conflict"],
  [fixture.valid, fixture.wrongTotal, args, "tally.combine"],
  [fixture.valid, fixture.valid.subarray(0, -1), args, "invalid-wire"],
  [fixture.valid, Buffer.alloc(0), args, "invalid-wire"],
  [fixture.valid, Buffer.alloc(16 * 1024 * 1024 + 1), args, "limits.exceeded"],
] as const) {
  assert.equal(agree(pair(left, right), 1, parameters), "refuse " + reason);
  assert.equal(agree(pair(right, left), 1, parameters), "refuse " + reason);
}
assert.equal(agree(pair(fixture.valid, fixture.valid), 1, ["test", pin, pin]), "refuse lock.code");
assert.equal(agree(Buffer.alloc(3)), "refuse invalid-wire");
assert.equal(agree(Buffer.alloc(5, 255)), "refuse invalid-wire");
assert.equal(agree(Buffer.alloc(32 * 1024 * 1024 + 5)), "refuse limits.exceeded");
console.log(
  "Signed views agreed or identified the first differing close or count in both directions.",
);
