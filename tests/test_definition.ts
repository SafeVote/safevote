// Independently frame signed test evidence for the native definition reader.
// The generator supplies signatures and checkpoints, and Lean checks them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import {
  definitionFixture,
  definitionLines,
  frameDefinition as frame,
  type DefinitionView as View,
} from "./definition-fixture.ts";
import { sha256, treeHash } from "../engine/log.ts";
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
for (const [i, effect, changed] of [
  [
    0,
    "count",
    [
      [3, 0],
      [3, 1, 0],
      [8, 0, 2, 0, 1],
    ],
  ],
  [
    1,
    "void",
    [
      [3, 0],
      [3, 1, 0],
      [8, 0, 9, 0, 0],
      [8, 0, 9, 0, 4, 0, 1],
      [8, 0, 9, 1, 0],
      [8, 0, 9, 1, 4, 0, 1],
    ],
  ],
] as const) {
  assert.deepEqual(item(amendments, i), {
    position: 7 + i,
    version: 2 + i,
    state: 1 + i,
    stateDigest: hex(raw(53 + i)),
    definition: hex(sha256(raw(3 + i))),
    effects: [["city", effect]],
    changed,
    stage: "pre-close",
  });
}
assert.deepEqual(final, {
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
  assert.deepEqual(parse(history([])), expected);
  assert.deepEqual(parse(history([previous])), { ...expected, oldest: 1 });
  history([locked], "row.body-digest");
  history([previous, previous], "definition.history");
  console.log("Verified a version-two lock and tally, with and without the optional first draft.");
} finally {
  rmSync(parent, { recursive: true, force: true });
}
