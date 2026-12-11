// What an observer can learn from ONE ordinary final. Only label a row after
// Lean has authenticated the complete record under the independently held pins.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  verifyAdmissions,
  verifyAgreement,
  verifyAgreementReport,
  verifyDisposition,
} from "../clients/typescript/safevote.ts";
import { definitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { privacyWorlds } from "./privacy-worlds.ts";
import { treeHash } from "./reference/log.ts";
import { tallyFixture } from "./tally-fixture.ts";

const fixture = tallyFixture();
const pin = Buffer.from(fixture.pin, "hex");
const code = Buffer.from(fixture.election, "hex");
const budget = { depth: 16, size: 1 << 20 };
const isArray = (value: Value | undefined): value is readonly Value[] => Array.isArray(value);
function array(value: Value | undefined): readonly Value[] {
  assert(isArray(value));
  return value;
}
function unpack(raw: Buffer): readonly Value[] {
  const decoded = decode(budget, raw);
  assert(decoded.ok);
  return array(decoded.value);
}
function hex(value: Value | undefined) {
  assert(value instanceof Uint8Array && value.length === 32);
  return Buffer.from(value).toString("hex");
}
// The saved earlier tracker comes from the original signed ballot header
// attachment. Its owner needs neither a later receipt nor a registration.
const firstHeader = unpack(item(definitionLines("tests/fixtures/tally.txt"), 28));
const message = encode(budget, [code, "ballot-header", 1n, firstHeader.slice(0, -1)]);
assert(message.ok);
const receipt = {
  pin: fixture.pin,
  code: fixture.election,
  revision: 1,
  tracker: createHash("sha256").update("sv2/id\0").update(message.bytes).digest("hex"),
};

const verifier = ".lake/build/bin/safevote";
function observed(record: Buffer, definition = pin, election = code) {
  const verdict = Buffer.from(
    verifyDisposition(verifier, "test", definition, election, record),
  ).toString();
  if (verdict.startsWith("refuse ")) throw Error(verdict.trimEnd());
  const report = fieldsOf(parse(verdict));
  // The CLI reports tracker, revision, position and count status; anyone can
  // also read the handle and credential ID from each authenticated log entry.
  const count = record.readUInt32BE(4);
  let offset = 32; // SVT1 tag and seven u32 counts
  function nextFrame() {
    const size = record.readUInt32BE(offset);
    offset += 4;
    const start = offset;
    offset += size;
    assert(offset <= record.length);
    return record.subarray(start, offset);
  }
  for (let i = 0; i < 5; i++) nextFrame(); // definition, canvass, lock, head, checkpoint
  const rawEntries = Array.from({ length: count }, nextFrame);
  const entries = rawEntries.map(unpack);
  const ballots = entries.flatMap((entry, position) => {
    if (entry[0] !== "ballot-header") return [];
    const [handle, credential, , revision] = array(entry[5]);
    assert(typeof revision === "bigint");
    return [
      {
        position,
        tracker: hex(entry[3]),
        handle: hex(handle),
        credential: hex(credential),
        revision: Number(revision),
      },
    ];
  });
  const changes = entries.flatMap((entry, position) => {
    if (entry[0] !== "roll-amend") return [];
    const [handle, newId, effect] = array(entry[5]);
    return [{ position, handle: hex(handle), newId: hex(newId), effect }];
  });
  return {
    ballots,
    changes,
    rawEntries,
    rowTypes: entries.map((row) => row[0]),
    contests: report["contests"],
    dispositions: itemsOf(report["ballots"]).map(fieldsOf),
    counted: report["counted"],
  };
}

for (const [record, expectedCounted] of [
  [fixture.valid, 2],
  [fixture.empty, 0],
] as const) {
  const { ballots, changes, dispositions, counted } = observed(record);
  assert.equal(counted, expectedCounted);
  const [original, peer, later] = [item(ballots, 0), item(ballots, 1), item(ballots, 2)];
  // Without any receipt, group public ballots by handle. Matching revisions
  // alone would conflate the two initial returns; matching keys would miss the reissue.
  const revisions = (handle: string) =>
    ballots.filter((row) => row.handle === handle).map((row) => row.revision);
  const handles = [...new Set(ballots.map((row) => row.handle))];
  assert.deepEqual(handles.map(revisions), [[1, 2], [1]]);
  assert.equal(original.handle, later.handle);
  assert.notEqual(peer.handle, later.handle);
  assert.notEqual(original.credential, later.credential);
  assert.deepEqual(changes, [
    { position: 8, handle: original.handle, newId: later.credential, effect: "void-earlier" },
  ]);
  assert.deepEqual(
    dispositions,
    ballots.map(({ tracker, revision, position }, i) => ({
      tracker,
      revision,
      position,
      counted: expectedCounted === 2 && i !== 0,
    })),
  );

  // A holder of the original tracker can now pick out their target group.
  const selected = ballots.filter(
    (row) => row.tracker === receipt.tracker && row.revision === receipt.revision,
  );
  assert.deepEqual(selected, [original]);
  const targetHandle = item(selected, 0).handle;
  const linked = ballots.filter((row) => row.handle === targetHandle);
  assert.deepEqual(
    linked.map((row) => [row.position, row.revision]),
    [
      [7, 1],
      [10, 2],
    ],
  );
  assert.equal(peer.position, 9);
  assert.notEqual(later.tracker, receipt.tracker);
}
assert.throws(() => observed(fixture.wrongTotal), { message: "refuse tally.combine" });
// A and B each cast Yes. In one possible history A casts No at revision 2;
// in the other B does. Each observer below receives only one ordinary final.
const worlds = await privacyWorlds();
const definition = Buffer.from(worlds.pins.definition, "hex");
const election = Buffer.from(worlds.pins.election, "hex");
const common = fieldsOf(
  parse(
    Buffer.from(verifyAdmissions(verifier, "test", definition, election, worlds.common)).toString(),
  ),
);
assert.equal(common["size"], 9);
assert.deepEqual(
  [worlds.receipt.pin, worlds.receipt.code, worlds.receipt.revision],
  [worlds.pins.definition, worlds.pins.election, 1],
);
assert.deepEqual(
  itemsOf(common["ballots"]).map((r) => {
    const { position, revision, tracker } = fieldsOf(r);
    return [position, revision, tracker];
  }),
  [
    [7, 1, worlds.receipt.tracker],
    [8, 1, worlds.otherTracker],
  ],
);

function heldCheckpointTimes(record: Buffer) {
  // Ask Lean for this one final's authenticated checkpoint metadata. Comparing
  // it with itself permits this report even when the other world has a fork.
  const report = fieldsOf(
    parse(
      Buffer.from(
        verifyAgreementReport(verifier, "test", definition, election, record, record),
      ).toString(),
    ),
  );
  const side = fieldsOf(report["left"]);
  return ["throughCanvass", "final"].map((name) => {
    const { size, origin, intakeSignedAt, witnesses } = fieldsOf(side[name]);
    assert(typeof intakeSignedAt === "number" && itemsOf(witnesses).length > 0);
    return { size, origin, intakeSignedAt, witnesses };
  });
}
function counterfactual(record: Buffer, targetReturns: boolean) {
  const view = observed(record, definition, election);
  assert.equal(view.counted, 2);
  const contests = itemsOf(view.contests).map(fieldsOf);
  assert.equal(contests.length, 1);
  const groups = itemsOf(item(contests, 0)["groups"]).map(fieldsOf);
  assert.equal(groups.length, 1);
  assert.deepEqual(item(groups, 0)["totals"], [1, 1]);
  assert.equal(item(groups, 0)["ballots"], 2);
  assert.deepEqual(view.changes, []);
  assert.equal(view.ballots.length, 3);
  const original = item(view.ballots, 0),
    peer = item(view.ballots, 1),
    later = item(view.ballots, 2);
  assert.notEqual(original.handle, peer.handle);
  const slots = view.ballots.map((row) => [row.position, row.revision]);
  assert.deepEqual(slots, [
    [7, 1],
    [8, 1],
    [9, 2],
  ]);
  const returning = targetReturns ? original : peer;
  assert.equal(later.credential, returning.credential);
  assert.equal(later.handle, returning.handle);
  const countedSlots = targetReturns ? [8, 9] : [7, 9];
  assert.deepEqual(
    view.dispositions,
    view.ballots.map(({ tracker, position, revision }) => ({
      tracker,
      position,
      revision,
      counted: countedSlots.includes(position),
    })),
  );

  // Selecting a target by their earlier receipt requires neither an external
  // identity mapping nor the counted field released by the disposition report.
  const selected = view.ballots.filter(
    (row) => row.tracker === worlds.receipt.tracker && row.revision === worlds.receipt.revision,
  );
  assert.equal(selected.length, 1);
  const target = item(selected, 0);
  assert.equal(target.position, 7);
  const targetSlots = view.ballots
    .filter((row) => row.handle === target.handle)
    .map((row) => row.position);
  assert.deepEqual(targetSlots, targetReturns ? [7, 9] : [7]);
  assert.equal(item(view.dispositions, 0)["counted"], !targetReturns);

  // A different observer is given the fixture registrar's person-to-handle
  // mapping. This join has no tracker input. The final itself supplies no names.
  const registrationSlots = (handle: string) =>
    view.ballots.filter((row) => row.handle === handle).map((row) => row.position);
  assert.deepEqual(registrationSlots(worlds.targetHandle), targetReturns ? [7, 9] : [7]);
  assert.deepEqual(registrationSlots(worlds.otherHandle), targetReturns ? [8] : [8, 9]);

  const beforeRecast = view.rawEntries.slice(0, 9);
  assert.equal(Buffer.from(treeHash(beforeRecast)).toString("hex"), common["root"]);
  return {
    beforeRecast,
    rowTypes: view.rowTypes,
    slots,
    contests: view.contests,
    times: heldCheckpointTimes(record),
  };
}
const targetWorld = counterfactual(worlds.targetReturns, true);
const otherWorld = counterfactual(worlds.otherReturns, false);
assert.deepEqual(targetWorld, otherWorld);
assert.equal(
  Buffer.from(
    verifyAgreement(
      verifier,
      "test",
      definition,
      election,
      worlds.targetReturns,
      worlds.otherReturns,
    ),
  )
    .toString()
    .trimEnd(),
  "refuse log.voting-conflict",
);
console.log(
  "Verified which voter returned again across two signed finals with identical public schedules and totals.",
);
