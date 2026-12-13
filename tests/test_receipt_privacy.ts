// What an observer can learn from ONE ordinary final. Only label a row after
// Lean has authenticated the complete record under the independently held pins.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  verifyAdmissions,
  verifyAgreement,
  verifyAgreementReport,
  verifyDisposition,
  verifyReceiptLookup,
} from "../clients/typescript/safevote.ts";
import { receiptEvidence } from "../ui/receipt/request.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { privacyWorlds } from "./privacy-worlds.ts";
import { printNote, readCheckpoint, readNote, treeHash } from "./reference/log.ts";
import { tallyLog } from "./results-export-fixture.ts";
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
  const { entries: rawEntries, ballotHeaders, lifecycleBodies, checkpoint } = tallyLog(record);
  const entries = rawEntries.map(unpack);
  const ballots = entries.flatMap((entry, position) => {
    if (entry[0] !== "ballot-header") return [];
    // The v1 projection carries identity links and order, with no time field.
    assert.equal(entry.length, 6);
    assert.equal(entry[1], 1n);
    const projection = array(entry[5]);
    assert.equal(projection.length, 4);
    const [handle, credential, state, revision] = projection;
    assert.equal(state, 0n);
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
    ballotHeaders,
    lifecycleBodies,
    checkpoint,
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

function heldCheckpointTimes(record: Buffer, canvassSize: number) {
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
  return ["throughCanvass", "final"].map((name, index) => {
    const { size, origin, intakeSignedAt, witnesses } = fieldsOf(side[name]);
    assert.equal(size, canvassSize + index);
    assert.equal(intakeSignedAt, 1800000000 + canvassSize + index);
    assert.deepEqual(
      itemsOf(witnesses).map((w) => fieldsOf(w)["signedAt"]),
      [1800000001 + canvassSize + index],
    );
    return { size, origin, intakeSignedAt, witnesses };
  });
}
async function counterfactual(record: Buffer, targetReturns: boolean, withdrawn: boolean) {
  const view = observed(record, definition, election);
  assert.equal(view.counted, withdrawn ? 0 : 2);
  const contests = itemsOf(view.contests).map(fieldsOf);
  assert.equal(contests.length, 1);
  assert.equal(item(contests, 0)["id"], "city");
  const groups = itemsOf(item(contests, 0)["groups"]).map(fieldsOf);
  if (withdrawn) assert.deepEqual(groups, []);
  else {
    assert.equal(groups.length, 1);
    assert.deepEqual(item(groups, 0)["totals"], [1, 1]);
    assert.equal(item(groups, 0)["ballots"], 2);
  }
  assert.deepEqual(view.changes, []);
  assert.equal(view.ballots.length, 3);
  const original = item(view.ballots, 0),
    peer = item(view.ballots, 1),
    later = item(view.ballots, 2);
  assert.equal(original.tracker, worlds.receipt.tracker);
  assert.equal(peer.tracker, worlds.otherTracker);
  assert.equal(new Set(view.ballots.map((row) => row.tracker)).size, 3);
  assert.notEqual(original.handle, peer.handle);
  assert.notEqual(original.credential, peer.credential);
  const slots = view.ballots.map((row) => [row.position, row.revision]);
  assert.deepEqual(slots, [
    [7, 1],
    [8, 1],
    [9, 2],
  ]);
  const returning = targetReturns ? original : peer;
  assert.equal(later.credential, returning.credential);
  assert.equal(later.handle, returning.handle);
  const countedSlots = withdrawn ? [] : targetReturns ? [8, 9] : [7, 9];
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
  const firstCounts = !withdrawn && !targetReturns;
  assert.equal(item(view.dispositions, 0)["counted"], firstCounts);
  const reply = await verifyReceiptLookup(
    verifier,
    "test",
    definition,
    election,
    receiptEvidence(record, worlds.receipt),
  );
  assert.deepEqual(parse(Buffer.from(reply).toString()), {
    status: firstCounts ? "counted" : "excluded",
    size: withdrawn ? 15 : 13,
    root: Buffer.from(view.checkpoint.root).toString("hex"),
    unchecked: [],
  });
  assert.deepEqual(
    view.rowTypes.slice(10),
    withdrawn
      ? ["close-row", "decision", "decision", "close-row", "count-row"]
      : ["close-row", "close-row", "count-row"],
  );
  if (withdrawn) {
    for (const [i, handle] of [original.handle, peer.handle].entries()) {
      const row = unpack(item(view.rawEntries, 11 + i));
      const body = item(view.lifecycleBodies, 1 + i);
      const [signedHandle, trackers, status] = array(row[5]);
      assert.deepEqual([hex(signedHandle), trackers, status], [handle, [], "not-counted"]);
      assert.equal(hex(row[4]), createHash("sha256").update(body).digest("hex"));
      const fields = unpack(body);
      assert.deepEqual(
        [hex(fields[0]), ...fields.slice(1, 4)],
        [handle, [], "not-counted", "reason.withdrawn"],
      );
    }
  }

  // A different observer is given the fixture registrar's person-to-handle
  // mapping. This join has no tracker input. The final itself supplies no names.
  const registrationSlots = (handle: string) =>
    view.ballots.filter((row) => row.handle === handle).map((row) => row.position);
  assert.deepEqual(registrationSlots(worlds.targetHandle), targetReturns ? [7, 9] : [7]);
  assert.deepEqual(registrationSlots(worlds.otherHandle), targetReturns ? [8] : [8, 9]);

  const beforeRecast = view.rawEntries.slice(0, 9);
  assert.equal(Buffer.from(treeHash(beforeRecast)).toString("hex"), common["root"]);
  return {
    throughVoting: {
      entries: view.rawEntries.slice(0, 11),
      headers: view.ballotHeaders,
      ballots: view.ballots,
    },
    comparable: {
      beforeRecast,
      rowTypes: view.rowTypes,
      slots,
      contests: view.contests,
      times: heldCheckpointTimes(record, withdrawn ? 14 : 12),
    },
  };
}
const targetWorld = await counterfactual(worlds.targetReturns, true, false);
const otherWorld = await counterfactual(worlds.otherReturns, false, false);
const targetVoid = await counterfactual(worlds.targetVoid, true, true);
const otherVoid = await counterfactual(worlds.otherVoid, false, true);
assert.deepEqual(targetWorld.comparable, otherWorld.comparable);
assert.deepEqual(targetVoid.comparable, otherVoid.comparable);
assert.deepEqual(targetWorld.throughVoting, targetVoid.throughVoting);
assert.deepEqual(otherWorld.throughVoting, otherVoid.throughVoting);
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
// A reader who kept intermediate SVA1 packets has additional timing evidence.
// Lean authenticates each original packet before we inspect its signed note.
const saved = amendedFixture();
const savedPin = Buffer.from(saved.pin, "hex");
const savedCode = Buffer.from(saved.election, "hex");
function replaySnapshot(packet: Buffer) {
  return Buffer.from(verifyAdmissions(verifier, "test", savedPin, savedCode, packet))
    .toString()
    .trimEnd();
}
function checkpointObservation(packet: Buffer) {
  const report = fieldsOf(parse(replaySnapshot(packet)));
  // SVA1's framed SVD1 starts at 20. Skip its header and the definition,
  // roll head, and lock frames. The fourth frame holds this prefix's note.
  let offset = 20 + 20;
  for (let i = 0; i < 3; i++) offset += 4 + packet.readUInt32BE(offset);
  const start = offset + 4;
  const note = readNote(packet.subarray(start, start + packet.readUInt32BE(offset)));
  const head = readCheckpoint(note.text);
  assert.equal(head.size, report["size"]);
  assert.equal(Buffer.from(head.root).toString("hex"), report["root"]);
  assert.equal(note.lines.length, 2);
  assert.equal(item(note.lines, 0).name, head.origin);
  const times = note.lines.map((line) => Number(Buffer.from(line.signature).readBigUInt64BE()));
  const last = fieldsOf(item(itemsOf(report["ballots"]), -1));
  return { start, note, size: head.size, state: report["state"], times, last };
}

const packets = [...saved.prefixes, saved.valid];
const snapshots = packets.map(checkpointObservation);
assert.deepEqual(
  snapshots.map((row) => row.size),
  [8, 9, 10, 11, 12, 13],
);
const tips = snapshots.filter(({ last, size }) => last["position"] === size - 1);
assert.deepEqual(
  tips.map(({ last, times }) => [last["position"], last["revision"], times]),
  [
    [7, 1, [1800000008, 1800000009]],
    [9, 1, [1800000010, 1800000011]],
    [12, 2, [1800000013, 1800000014]],
  ],
);
// A rule change advances the signed clock while the last ballot stays put.
const first = item(snapshots, 0);
const amended = item(snapshots, 1);
assert.deepEqual([first.state, amended.state], [0, 1]);
assert.equal(first.last["tracker"], amended.last["tracker"]);
assert.deepEqual(amended.times, [1800000009, 1800000010]);
for (const i of [0, 1]) {
  const line = item(first.note.lines, i);
  const signature = Buffer.from(line.signature);
  signature.writeBigUInt64BE(signature.readBigUInt64BE() + 1n);
  const changed = Buffer.from(item(packets, 0));
  changed.set(
    printNote({ ...first.note, lines: first.note.lines.with(i, { ...line, signature }) }),
    first.start,
  );
  assert.equal(replaySnapshot(changed), "refuse log.signature");
}
console.log(
  "Verified voter A's first receipt across four signed counts, including both withdrawals, and authenticated the public and saved checkpoint times.",
);
