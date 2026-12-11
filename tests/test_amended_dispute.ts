// Use signed entries for selectors. Only Lean decides what survives the
// amendments, which receipt was selected and which parts enter the count.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { amendedFixture, frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { definitionLines, parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";
import { decode } from "./reference/cbor.ts";

type Final = { pin: string; election: string; valid: Buffer };
function run(
  f: Final,
  [operation, ...flags]: [string, ...string[]],
  bytes: Buffer,
  refusal?: string,
) {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    [operation, "test", f.pin, f.election, ...flags],
    bytes,
    4096,
  );
  if (result.error) throw result.error;
  const text = result.stdout.toString();
  assert.equal(result.status, refusal ? 1 : 0, text + result.stderr.toString());
  assert.equal(result.stderr.length, 0);
  assert.match(text, /^[^\r\n]+\n$/);
  if (refusal) assert.equal(text, "refuse " + refusal + "\n");
  return text;
}

function selector(entry: Buffer, position: number, revision: number) {
  const decoded = decode({ depth: 16, size: 65536 }, entry);
  assert(decoded.ok && Array.isArray(decoded.value));
  const id: unknown = decoded.value[3];
  assert(id instanceof Uint8Array && id.length === 32);
  const bytes = Buffer.alloc(40);
  bytes.writeUInt32BE(position);
  bytes.set(id, 4);
  bytes.writeUInt32BE(revision, 36);
  return bytes;
}
const command = "verify-amended-admission-dispute";
function packet(select: Buffer, admission: Buffer, final: Buffer) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(admission.length);
  return Buffer.concat([select, size, admission, final]);
}
function compare(
  f: Final,
  select: Buffer,
  admission: Buffer,
  ballot: "selected" | "excluded" | "slot-conflict",
  firstDifference: number | null = null,
) {
  const expected = {
    definitionPin: f.pin,
    electionCode: f.election,
    history: firstDifference === null ? "consistent" : "divergent",
    ballot,
  };
  const wire = packet(select, admission, f.valid);
  for (const privateMode of [false, true]) {
    const answer = privateMode
      ? {
          ...expected,
          firstDifference,
          admissionSha256: hash("sha256", admission),
          finalSha256: hash("sha256", f.valid),
        }
      : expected;
    const line = run(f, privateMode ? [command, "--private"] : [command], wire);
    assert.deepEqual(parse(line), answer);
    assert.equal(line.length, JSON.stringify(answer).length + 1);
  }
}

// The archived mixed sample has a canvass checkpoint only. Generate its
// pre-close notes and signed rival entries under the same fresh election.
const generated = parseDefinitionLines(
  execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--restored-amended-tally", "--disputes"],
    { encoding: "utf8", maxBuffer: 2 << 20 },
  ),
);
assert.equal(generated.length, 75);
const raw = (i: number) => item(generated, i);
const mixed = mixedAmendedFixture(true, generated.slice(0, 66));
// Both modes use the same bounded selector and single-source framing.
const noInput = Buffer.alloc(0);
const header = Buffer.alloc(44);
for (const flags of [[], ["--private"]]) {
  run(mixed, [command, ...flags], header.subarray(0, 43), "invalid-wire");
  run(mixed, [command, ...flags], header, "invalid-wire");
}
run(mixed, [command, "--private", "--private"], noInput, "invalid-arguments");
run(mixed, [command, "--two-sources"], noInput, "invalid-arguments");
header.writeUInt32BE(16 * 1024 * 1024 + 1, 40);
run(mixed, [command], header, "limits.exceeded");

const { view } = mixed;
const entries = view.rules.entries.slice(0, 11);
const early: AdmissionsView = {
  ...view,
  ballots: view.ballots.slice(0, 1),
  rules: { ...view.rules, entries: entries.slice(0, 8), changes: [], note: raw(66) },
};
const full: AdmissionsView = { ...view, rules: { ...view.rules, entries, note: raw(67) } };
const [, credential, parts] = item(view.ballots, 1);
const rival: AdmissionsView = {
  ...full,
  rules: { ...full.rules, entries: entries.with(10, raw(68)), note: raw(70) },
  ballots: view.ballots.with(1, [raw(69), credential, parts]),
};
const alternate: AdmissionsView = {
  ...early,
  rules: {
    ...early.rules,
    entries: [...early.rules.entries, raw(71)],
    changes: [[raw(72), raw(73)]],
    note: raw(74),
  },
};
const before = selector(item(entries, 7), 7, 1);
const after = selector(item(entries, 10), 10, 1);

// Removal and restoration leave only the library part on the first
// receipt. Both receipts are selected, but only the later one adds to city.
compare(mixed, before, frameAdmissions(early), "selected");
compare(mixed, after, frameAdmissions(full), "selected");
const selected = fieldsOf(parse(run(mixed, ["verify-amended-canvass"], mixed.canvass)))["selected"];
assert.deepEqual(
  itemsOf(selected).map((x) => [fieldsOf(x)["position"], fieldsOf(x)["parts"]]),
  [
    [7, ["library"]],
    [10, ["library", "city"]],
  ],
);
const final = fieldsOf(parse(run(mixed, ["verify-amended-tally"], mixed.valid)));
assert.equal(final["counted"], 2);
const group = (ballots: number, totals: number[]) => [
  { cells: [{ unit: "ward", category: "voter" }], ballots, totals },
];
assert.deepEqual(final["contests"], [
  { id: "library", groups: group(2, [1, 1]), unknown: [] },
  { id: "city", groups: group(1, [0, 1]), unknown: [] },
]);

// Same statement and tracker at the same position, different signed bytes.
assert.deepEqual(selector(raw(68), 10, 1), after);
assert(!item(entries, 10).equals(raw(68)));
compare(mixed, after, frameAdmissions(rival), "slot-conflict", 10);
// The amendment fork occurs after the common receipt at position seven.
compare(mixed, before, frameAdmissions(alternate), "selected", 8);

// A genuine body from the other branch cannot be used at a shared entry.
const misplaced = frameAdmissions({
  ...full,
  rules: { ...full.rules, changes: full.rules.changes.with(0, [raw(72), raw(73)]) },
});
run(mixed, [command, "--private"], packet(after, misplaced, mixed.valid), "row.body-digest");
// Both packets are checked before an absent receipt can be reported.
const absent = selector(item(entries, 10), 10, 2);
run(mixed, [command], packet(absent, frameAdmissions(full), mixed.valid), "row.missing");
const [, wrong, why] = item(mixed.refusals, 1);
run(mixed, [command, "--private"], packet(absent, frameAdmissions(full), wrong), why);

// West revision one was voided by reissue. Rejecting revision two cannot
// bring it back. East remains selected with *no* contributing city part.
const previous = amendedFixture(definitionLines("tests/fixtures/amended-close.txt").slice(0, 64));
const tally = amendedTallyFixture();
const receipt = (position: number, revision: number) =>
  selector(item(previous.view.rules.entries, position), position, revision);
compare(tally, receipt(7, 1), item(previous.prefixes, 0), "excluded");
compare(tally, receipt(12, 2), previous.valid, "selected");
const empty = { ...tally, valid: tally.empty };
const result = fieldsOf(parse(run(empty, ["verify-amended-tally"], empty.valid)));
assert.equal(result["counted"], 1);
assert.deepEqual(result["contests"], [{ id: "city", groups: [], unknown: [] }]);
compare(empty, receipt(7, 1), previous.valid, "excluded");
compare(empty, receipt(12, 2), previous.valid, "excluded");
compare(empty, receipt(9, 1), item(previous.prefixes, 2), "selected");
console.log("Checked amended receipt selection, surviving parts, reissue and signed forks.");
