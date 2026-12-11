import { readAmendmentReview } from "../clients/typescript/definition-review.ts";
import { readRules } from "../ui/draft/rules.ts";
import { describeRules } from "../ui/i18n/rules.ts";
// Independently frame signed test evidence for the native definition reader.
// The generator supplies signatures and checkpoints, and Lean checks them.
import { amendmentExample } from "./rule-review-fixture.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { definitionResponse } from "../clients/typescript/definition-response.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import {
  definitionFixture,
  definitionLines,
  parseDefinitionLines,
  frameDefinition as frame,
  type DefinitionView as View,
} from "./definition-fixture.ts";
import { sha256, treeHash } from "./reference/log.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";

const {
  pin,
  election,
  view,
  raw,
  valid: packet,
  stale,
  recorded,
  staleBallot,
  wrongPart,
  tracker,
  root,
  ballotFrame,
} = definitionFixture();
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");
const pins = ["test", pin, election];
const prefix = view.entries.slice(0, 7);
function run(input: Buffer, refusal?: string, args = pins, command = "verify-definition"): string {
  const result = runPublicVerifier(".lake/build/bin/safevote", [command, ...args], input, 1 << 20);
  if (result.error) throw result.error;
  const output = result.stdout.toString();
  assert.equal(result.status, refusal ? 1 : 0, result.stderr.toString() + output);
  assert.match(output, /^[^\r\n]+\n$/);
  if (refusal) assert.equal(output, "refuse " + refusal + "\n");
  return output.slice(0, -1);
}
const final = fieldsOf(parse(run(packet)));
const amendments = itemsOf(final["amendments"]);
assert.equal(amendments.length, 2);
for (const i of [0, 1]) {
  assert.deepEqual(
    item(amendments, i),
    amendmentExample(i, 7 + i, hex(raw(53 + i)), pin, hex(sha256(raw(3))), hex(sha256(raw(3 + i)))),
  );
}
const ruleRows = itemsOf(final["rules"]);
assert.equal(ruleRows.length, 20);
assert.deepEqual(ruleRows[19], [
  "contest",
  "city",
  "plurality",
  "1",
  "0",
  "0",
  "1",
  "dl",
  "sum",
  [],
  [],
  [],
  ["plurality", []],
  [],
]);
assert.deepEqual(final, {
  rules: ruleRows,
  ruleChanges: [],
  version: 3,
  lockedVersion: 1,
  oldest: 1,
  state: 2,
  stateDigest: hex(raw(54)),
  definition: hex(sha256(raw(4))),
  root: hex(treeHash(view.entries)),
  size: 10,
  amendments,
});
// Keep the transport lossless even above the last safe binary64 integer.
const wide = Buffer.from(
  JSON.stringify({
    ...final,
    version: "18446744073709551615",
    lockedVersion: "18446744073709551613",
    amendments: amendments.map((a, i) =>
      Object.assign({}, fieldsOf(a), { version: String(18446744073709551614n + BigInt(i)) }),
    ),
  }),
);
assert.equal(definitionResponse(wide, 10, 2, 0), wide);
for (const version of [2 ** 53, "7", "18446744073709551616", "01", 0]) {
  const bytes = Buffer.from(JSON.stringify({ ...final, version }));
  assert.throws(() => definitionResponse(bytes, 10, 2, 0), /invalid-definition-response/);
}
assert.throws(() => definitionResponse(wide, 9, 2, 0), /invalid-definition-response/);
assert.throws(() => definitionResponse(wide, 10, 1, 0), /invalid-definition-response/);
assert.throws(() => definitionResponse(wide, 10, 2, 1), /invalid-definition-response/);
const beforeBallot = view.entries.slice(0, -1);
assert.deepEqual(fieldsOf(parse(run(frame({ ...view, note: raw(55), entries: beforeBallot })))), {
  ...final,
  root: hex(treeHash(beforeBallot)),
  size: 9,
});

// These alternates are witnessed in their own right. A mismatched root or a
// damaged row digest must not stand in for a signature, chain or policy refusal.
for (const [entry, note, definition, reason] of [
  [9, 47, 3, "amend.signature"],
  [11, 48, 3, "amend.signature"],
  [13, 49, 3, "amend.chain"],
  [15, 50, 3, "amend.chain"],
  [17, 51, 19, "amend.field"],
] as const) {
  run(
    frame({
      ...view,
      note: raw(note),
      entries: [...prefix, raw(entry)],
      changes: [[raw(entry + 1), raw(definition)]],
    }),
    reason,
  );
}
run(
  frame({
    ...view,
    note: raw(52),
    entries: [...prefix, raw(5), raw(20)],
    changes: [
      [raw(6), raw(3)],
      [raw(21), raw(4)],
    ],
  }),
  "amend.contests",
);
run(stale, "ballot.state");
run(frame({ ...view, note: raw(55) }), "log.root");
run(frame({ ...view, changes: view.changes.slice(0, 1) }), "row.missing");
run(frame({ ...view, changes: view.changes.toReversed() }), "row.body-digest");
run(packet.subarray(0, -1), "invalid-wire");
run(Buffer.concat([packet, Buffer.of(0)]), "invalid-wire");
run(Buffer.alloc(16 * 1024 * 1024 + 1), "limits.exceeded");
for (const [offset, value] of [
  [4, 65],
  [8, 4097],
  [12, 257],
  [16, 65],
] as const) {
  const oversized = Buffer.from(packet);
  oversized.writeUInt32BE(value, offset);
  run(oversized, "limits.exceeded");
}
run(packet, "definition.invalid", ["live", hex(raw(1)), hex(raw(2))]);
run(packet, "row.body-digest", ["test", hex(raw(2)), hex(raw(2))]);
run(packet, "lock.code", ["test", hex(raw(1)), hex(raw(1))]);
console.log("Checked the witnessed correction, option change, signed alternates and stale state.");

const checkBallot = (data: Buffer, refusal?: string) =>
  run(data, refusal, pins, "verify-amended-ballot");
assert.equal(checkBallot(recorded), "recorded " + tracker + " " + root + " 9");
checkBallot(staleBallot, "ballot.state");
checkBallot(ballotFrame(packet, raw(41), raw(39)), "row.body-digest");
checkBallot(wrongPart, "ballot.part");
checkBallot(ballotFrame(packet, raw(38), raw(39), 1), "roll.range");
checkBallot(ballotFrame(packet, raw(38), raw(39), 0, [raw(1)]), "roll.root");
checkBallot(recorded.subarray(0, -1), "invalid-wire");
checkBallot(Buffer.concat([recorded, Buffer.of(0)]), "invalid-wire");
console.log("Checked the signed state-two ballot, its roll position, part and tracker.");

// The original keys were discarded. Generate a fresh election with three
// cosigned cuts of one history instead of replacing the checked-in vectors.
const generated = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-views.ts", "--definition-amend"], {
    encoding: "utf8",
    maxBuffer: 2 << 20,
  }),
);
assert.equal(generated.length, 77);
const fresh = definitionFixture(generated);
const trustedHistory = ["test", fresh.pin, fresh.election];
// Both branches are independently signed and witnessed. The option keeps its
// identifier and label but changes from a choice to a blank. Keeping earlier
// parts would change their meaning. A retention change also marks §4.13 row 16.
for (const [i, effect] of [
  [71, "void"],
  [74, "count"],
] as const) {
  const evidence = frame({
    ...fresh.view,
    entries: [...fresh.view.entries.slice(0, 7), fresh.raw(i)],
    note: fresh.raw(i + 2),
    changes: [[fresh.raw(i + 1), fresh.raw(70)]],
  });
  const output = run(evidence, effect === "count" ? "amend.contests" : undefined, trustedHistory);
  if (effect === "count") continue;
  const checked = fieldsOf(parse(output));
  assert.deepEqual(checked["ruleChanges"], [
    [16, ["retention", ["30", "40"]], ["retention", ["31", "41"]]],
  ]);
  const change = fieldsOf(item(itemsOf(checked["amendments"]), 0));
  for (const invalid of [
    { values: [] },
    { values: [[null, null]] },
    { options: [[0, 0, null, null]] },
    { position: 8 },
    { stage: "after-close" },
    { version: 3 },
  ]) {
    assert.throws(
      () => readAmendmentReview({ ...checked, amendments: [{ ...change, ...invalid }] }, 1),
      /invalid-definition-response/,
    );
  }
  assert.deepEqual(change["effects"], [["city", "void"]]);
  assert.deepEqual(change["options"], [[0, 0, "yes", "yes"]]);
  const rules = { ...readRules(checked["rules"]), review: readAmendmentReview(checked, 1) };
  for (const [locale, id, meaning, marker] of [
    ["en", "keeps identifier yes", "are void", "Changed since lock"],
    ["es", "conserva el identificador yes", "quedan anuladas", "Modificada desde"],
  ] as const) {
    const shown = describeRules(rules, locale);
    assert(shown.amendments.some((line) => line.includes(id)));
    assert(shown.amendments.some((line) => line.includes(meaning)));
    assert(shown.amendments.some((line) => line.includes('"choice"') && line.includes('"blank"')));
    assert(item(shown.lines, 16).includes(marker));
  }
  const paths = itemsOf(change["changed"]);
  assert.deepEqual(
    change["values"] &&
      item(
        itemsOf(change["values"]),
        paths.findIndex((p) => JSON.stringify(p) === "[8,0,9,0,1]"),
      ),
    ["choice", "blank"],
  );
  assert(!paths.some((p) => JSON.stringify(p) === "[8,0,9,0,0]"));
}
// Even a cosigned, witnessed critical amendment cannot introduce an unsupported version.
run(
  frame({
    ...fresh.view,
    entries: [...fresh.view.entries.slice(0, 7), fresh.raw(67)],
    note: fresh.raw(69),
    changes: [[fresh.raw(68), fresh.raw(3)]],
  }),
  "row.unknown-critical",
  trustedHistory,
);
const firstEntries = [...fresh.view.entries.slice(0, 7), fresh.raw(40)];
const amendedEntries = [...firstEntries, fresh.raw(5), fresh.raw(7)];
const repeatedEntries = [...amendedEntries, fresh.raw(37)];
const firstPacket = frame({
  ...fresh.view,
  entries: firstEntries,
  note: fresh.raw(56),
  changes: [],
});
const amendedPacket = frame({ ...fresh.view, entries: amendedEntries, note: fresh.raw(57) });
const repeatedPacket = frame({ ...fresh.view, entries: repeatedEntries, note: fresh.raw(58) });
const checkFresh = (input: Buffer, refusal?: string) =>
  run(input, refusal, trustedHistory, "verify-amended-ballot");
// Each ballot verifies when it is the first header for this handle.
assert.match(
  checkFresh(fresh.ballotFrame(firstPacket, fresh.raw(41), fresh.raw(42))),
  new RegExp("^recorded [0-9a-f]{64} " + hex(treeHash(firstEntries)) + " 7$"),
);
assert.equal(checkFresh(fresh.recorded), "recorded " + fresh.tracker + " " + fresh.root + " 9");
// Both longer histories verify as rule timelines. Neither is acceptable
// evidence for this command's first-revision, final-header contract.
for (const [packetBytes, entries] of [
  [amendedPacket, amendedEntries],
  [repeatedPacket, repeatedEntries],
] as const) {
  const report = fieldsOf(parse(run(packetBytes, undefined, trustedHistory)));
  assert.equal(report["root"], hex(treeHash(entries)));
  assert.equal(report["state"], 2);
}
checkFresh(fresh.ballotFrame(amendedPacket, fresh.raw(41), fresh.raw(42)), "log.inclusion");
checkFresh(fresh.ballotFrame(repeatedPacket, fresh.raw(38), fresh.raw(39)), "ballot.revision");
console.log(
  "Refused a non-final header and a second ballot for the same handle across amendments.",
);

// Neither a signed change nor a later restoration of the cap can excuse an
// intermediate definition that no longer fits the pinned one-leaf roll.
const shrink: View = {
  ...fresh.view,
  entries: [...fresh.view.entries.slice(0, 7), fresh.raw(60)],
  note: fresh.raw(62),
  changes: [[fresh.raw(61), fresh.raw(59)]],
};
const restore: View = {
  ...shrink,
  entries: [...shrink.entries, fresh.raw(64)],
  note: fresh.raw(66),
  changes: [...shrink.changes, [fresh.raw(65), fresh.raw(63)]],
};
for (const rules of [shrink, restore]) run(frame(rules), "limits.exceeded", trustedHistory);

// Generate a separate full SVT1 election and verify its lock under the same
// two pins with zero or one published draft. The generator also checks the
// independently expected tally and both signed roots against verify-tally.
const parent = mkdtempSync(join(tmpdir(), "safevote-definition-"));
try {
  const folder = join(parent, "sample");
  execFileSync(process.execPath, ["tests/generate-views.ts", "--scale-v2", "2", folder], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const read = (name: string) => readFileSync(join(folder, name));
  const locked = read("locked.bin"),
    previous = read("previous.bin");
  const rows = definitionLines(join(folder, "prefix.txt"));
  assert.equal(rows.length, 16);
  const trusted = ["test", hex(read("definition.bin")), hex(read("election.bin"))];
  const later: View = {
    locked,
    head: item(rows, 0),
    lock: item(rows, 1),
    note: item(rows, 2),
    prior: [],
    entries: rows.slice(3, 10),
    ceremony: rows.slice(10),
    changes: [],
  };
  const expected = {
    version: 2,
    lockedVersion: 2,
    oldest: 2,
    state: 0,
    stateDigest: hex(read("election.bin")),
    definition: hex(sha256(locked)),
    root: hex(treeHash(later.entries)),
    size: 7,
    amendments: [],
  };
  const history = (prior: Buffer[], reason?: string) =>
    run(frame({ ...later, prior }), reason, trusted);
  const published = fieldsOf(parse(history([])));
  const unchanged = { ...expected, rules: published["rules"], ruleChanges: [] };
  assert.equal(itemsOf(published["rules"]).length, 20);
  assert.deepEqual(published, unchanged);
  assert.deepEqual(parse(history([previous])), { ...unchanged, oldest: 1 });
  history([locked], "row.body-digest");
  history([previous, previous], "definition.history");
  console.log("Verified a version-two lock and tally, with and without the optional first draft.");
} finally {
  rmSync(parent, { recursive: true, force: true });
}
