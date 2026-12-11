// Public synthetic evidence. Derive selectors from the independently signed log
// entries and expected dispositions from the election scenario.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { disputeBranches } from "./dispute-branches.ts";
import { disputeDistricts } from "./dispute-districts.ts";
import { item, parse } from "./helpers.ts";
import { tallyFixture } from "./tally-fixture.ts";

const sample = disputeDistricts();
const { admission, districts } = sample;

function word(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function selector(position: number, tracker: Buffer, revision: number): Buffer {
  assert.equal(tracker.length, 32);
  return Buffer.concat([word(position), tracker, word(revision)]);
}

function packet(selected: Buffer, initial: Buffer, final: Buffer): Buffer {
  return Buffer.concat([selected, word(initial.length), initial, final]);
}

type Pins = { pin: string; election: string };
const trusted = (p: Pins) => ["test", p.pin, p.election];
function run(args: string[], input: Buffer, status: number): string {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-admission-dispute", ...args],
    input,
    4096,
  );
  if (result.error) throw result.error;
  const line = result.stdout.toString();
  assert.equal(result.status, status, line + result.stderr.toString());
  assert.equal(result.stderr.toString(), "");
  assert.match(line, /^[^\r\n]+\n$/);
  return line;
}
type History = "consistent" | "extends-past-close" | "divergent";
type Ballot = "counted" | "excluded" | "outside-close" | "slot-conflict";
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function expectReport(
  pins: Pins,
  selected: Buffer,
  initial: Buffer,
  final: Buffer,
  history: History,
  ballot: Ballot,
  firstDifference: number | null,
) {
  const input = packet(selected, initial, final);
  const publicFields = { definitionPin: pins.pin, electionCode: pins.election, history, ballot };
  for (const privateMode of [false, true]) {
    const expected = privateMode
      ? {
          ...publicFields,
          firstDifference,
          admissionSha256: digest(initial),
          finalSha256: digest(final),
        }
      : publicFields;
    const line = run([...trusted(pins), ...(privateMode ? ["--private"] : [])], input, 0);
    assert.deepEqual(parse(line), expected);
    // Lean emits compact JSON. This also rejects repeated keys hidden by JSON.parse.
    assert.equal(line.length, JSON.stringify(expected).length + 1);
  }
}
const originalTracker = sample.oldTracker;
const oldWest = selector(7, originalTracker, 1);
const east = selector(9, sample.tracker, 1);
const west = selector(10, sample.newTracker, 2);
expectReport(districts, oldWest, admission, districts.valid, "consistent", "excluded", null);
expectReport(districts, east, admission, districts.valid, "consistent", "counted", null);
expectReport(districts, west, admission, districts.valid, "consistent", "counted", null);
for (const final of [districts.freshWitness, districts.alternateVoting, districts.reordered]) {
  assert(!districts.valid.equals(final));
  expectReport(districts, east, admission, final, "consistent", "counted", null);
}

const args = trusted(districts);
function refuse(input: Buffer, reason: string, parameters: string[] = args) {
  assert.equal(run(parameters, input, 1), "refuse " + reason + "\n");
}
const valid = packet(oldWest, admission, districts.valid);
for (const wrong of [
  selector(8, originalTracker, 1),
  selector(7, sample.newTracker, 1),
  selector(7, originalTracker, 2),
  selector(0x01000007, originalTracker, 1),
])
  refuse(packet(wrong, admission, districts.valid), "row.missing", [...args, "--private"]);

const forged = Buffer.from(admission);
const note = sample.note;
const start = forged.indexOf(note);
assert(start >= 0);
const offset = start + note.length - 8;
forged[offset] = forged[offset] === 65 ? 66 : 65;
const [, damagedFinal, damage] = item(districts.refusals, 0);
for (const flags of [[], ["--private"]]) {
  refuse(packet(oldWest, forged, districts.valid), "log.signature", [...args, ...flags]);
  refuse(packet(oldWest, admission, damagedFinal), damage, [...args, ...flags]);
}
// Both replays must complete before the selector is interpreted. A valid final
// from a different election cannot be paired with this authenticated admission.
refuse(packet(selector(8, originalTracker, 1), admission, damagedFinal), damage, [
  ...args,
  "--private",
]);
refuse(packet(oldWest, admission, tallyFixture().valid), "row.body-digest", [...args, "--private"]);
refuse(valid, "row.body-digest", ["test", districts.election, districts.election]);
refuse(valid, "lock.code", ["test", districts.pin, districts.pin]);
for (const bad of [
  ["live", ...args.slice(1)],
  [...args, "--unknown"],
  [...args, "--private", "--private"],
  ["test", "00", districts.election],
]) {
  refuse(Buffer.alloc(0), "invalid-arguments", bad);
}
const empty = Buffer.alloc(0);
for (const wire of [
  valid.subarray(0, 43),
  packet(oldWest, empty, districts.valid),
  packet(oldWest, admission, empty),
  packet(oldWest, admission.subarray(0, -1), districts.valid),
  packet(oldWest, admission, districts.valid.subarray(0, -1)),
  packet(oldWest, Buffer.concat([admission, word(0)]), districts.valid),
  Buffer.concat([valid, word(0)]),
])
  refuse(wire, "invalid-wire");
const maximum = 16 * 1024 * 1024;
// The inclusive budgets admit the lengths themselves. Empty/malformed contents
// at that boundary still fail the independent packet readers.
refuse(Buffer.concat([oldWest, word(maximum), word(1)]), "invalid-wire");
refuse(packet(oldWest, Buffer.alloc(maximum), Buffer.alloc(maximum)), "invalid-wire");
refuse(Buffer.concat([oldWest, word(maximum + 1), word(1)]), "limits.exceeded");
refuse(packet(oldWest, Buffer.alloc(1), Buffer.alloc(maximum + 1)), "limits.exceeded");
refuse(Buffer.alloc(44 + 2 * maximum + 1), "limits.exceeded");
const branches = await disputeBranches();
const branchPins = { pin: branches.pins.definition, election: branches.pins.election };
for (const branch of branches.cases) {
  try {
    expectReport(
      branchPins,
      selector(branch.position, branch.tracker, branch.revision),
      branch.admission,
      branch.final,
      branch.history,
      branch.ballot,
      branch.firstDifference,
    );
  } catch (cause) {
    throw new Error("Failed signed dispute case: " + branch.label, { cause });
  }
}
console.log(
  `Verified signed district admissions and ${branches.cases.length} signed branch comparisons in public and private mode.`,
);
