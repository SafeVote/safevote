// What an observer can learn from ONE ordinary final. Only label a row after
// Lean has authenticated the complete record under the independently held pins.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyDisposition } from "../clients/typescript/safevote.ts";
import { definitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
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

function observed(record: Buffer) {
  const verdict = Buffer.from(
    verifyDisposition(".lake/build/bin/safevote", "test", pin, code, record),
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
  const entries = Array.from({ length: count }, () => unpack(nextFrame()));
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
console.log(
  "Verified public handle linkage and the earlier receipt holder's lookup across two signed canvasses.",
);
