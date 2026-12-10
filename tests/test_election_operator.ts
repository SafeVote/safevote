// Independent signed records exercise the host boundary with no signing keys.
import assert from "node:assert/strict";
import { readNote } from "./reference/log.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import {
  closeElection,
  countElection,
  rehearseElection,
  type Operators,
} from "../remote/format2/operator.ts";
import { finishSum, prepareSum, rehearseSum } from "../remote/format2/sum.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { frameElection, tallyFixture } from "./tally-fixture.ts";
const fields = definitionLines("tests/fixtures/tally.txt");
const raw = (index: number) => item(fields, index);
const { pin, election } = tallyFixture();
const pins = { definition: pin, election };
const history = frameAdmissions({
  rules: {
    locked: raw(0),
    head: raw(3),
    lock: raw(7),
    note: raw(6),
    prior: [],
    entries: fields.slice(9, 20),
    ceremony: fields.slice(20, 26),
    changes: [],
  },
  leaves: [
    [raw(4), raw(29)],
    [raw(31), raw(32)],
    [raw(33), raw(34)],
  ],
  replacements: [[8, raw(27), raw(5)]],
  ballots: [
    [raw(28), raw(29), [raw(30)]],
    [raw(35), raw(34), [raw(36)]],
    [raw(8), raw(5), [raw(26)]],
  ],
});
const limits = { depth: 16, size: 1024 * 1024 };
function list(value: Value): readonly Value[] {
  assert(typeof value !== "string" && typeof value !== "bigint" && !(value instanceof Uint8Array));
  return value;
}
function unpack(index: number) {
  const decoded = decode(limits, raw(index));
  assert(decoded.ok);
  return list(decoded.value);
}
function pack(values: readonly Value[]) {
  const result = encode(limits, values);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
const calls: string[] = [];
const returned = { entry: Buffer.from(raw(38)), body: Buffer.from(raw(43)) };
const ops: Operators = {
  voting(statement) {
    calls.push("voting");
    assert.deepEqual(statement, pack(unpack(43).slice(0, -1)));
    statement.fill(0);
    return returned;
  },
  canvass(statement) {
    calls.push("canvass");
    assert.deepEqual(statement, pack(unpack(97).slice(0, -1)));
    returned.body.fill(0);
    returned.entry.fill(0);
    return { entry: raw(96), body: raw(97) };
  },
  witness(checkpoint) {
    calls.push("witness");
    assert.deepEqual(checkpoint, Buffer.from(readNote(raw(95)).text));
    return raw(95);
  },
  count(statement) {
    calls.push("count");
    assert.deepEqual(statement, pack([...unpack(104).slice(0, 3), []]));
    // This genuine count signs one extra fingerprint, unlike the exact
    // statement requested. Even overwriting the argument must not permit it.
    statement.fill(0);
    return { entry: raw(103), body: raw(104) };
  },
};
const source = Buffer.from(history);
const initial = { ...pins };
const pending = closeElection(initial, source, ops);
source.fill(0);
initial.election = "00".repeat(32);
const closed = await pending;
assert.deepEqual(
  closed,
  frameElection(raw, { canvass: 95, checkpoint: 95, end: [38, 96], bodies: [43, 97], counts: [] }),
);
assert.deepEqual(calls, ["voting", "canvass", "witness"]);
calls.length = 0;
await assert.rejects(closeElection({ ...pins, definition: "" }, history, ops), /invalid-pin/);
await assert.rejects(closeElection(pins, Buffer.alloc(0), ops), /limits.exceeded/);
await assert.rejects(
  closeElection(pins, history, { ...ops, voting: () => ({ entry: raw(96), body: raw(97) }) }),
  /row.mismatch/,
);
const groups = list(item(unpack(104), 2));
const responses = pack([["city", groups.map((group) => item(list(group), 3))]]);
const prepared = await prepareSum(pins, closed);
const hex = (i: number) => raw(i).toString("hex");
assert.equal(prepared.counted, 2);
assert.deepEqual(prepared.contests, [
  {
    id: "city",
    groups: [
      {
        ballots: 2,
        columns: [
          [hex(98), hex(99)],
          [hex(100), hex(101)],
        ],
      },
    ],
  },
]);
const completed = await finishSum(pins, closed, responses);
assert.equal(completed.canvassRoot, prepared.canvassRoot);
assert.deepEqual(completed, await rehearseSum(pins, closed));
await assert.rejects(
  finishSum(pins, closed, Buffer.alloc(16 * 1024 * 1024 + 1)),
  /limits.exceeded/,
);
await assert.rejects(
  countElection(pins, closed, ops, () => {
    throw Error("guardian-offline");
  }),
  /guardian-offline/,
);
await assert.rejects(
  countElection(pins, closed, ops, () => pack([])),
  /tally.rows/,
);
assert.deepEqual(calls, []);
const mutable = Buffer.from(closed);
await assert.rejects(
  countElection(pins, mutable, ops, (request) => {
    assert.deepEqual(request, prepared);
    mutable.fill(0);
    return responses;
  }),
  /row.mismatch/,
);
await assert.rejects(rehearseElection(pins, closed, ops), /row.mismatch/);
assert.deepEqual(calls, ["count", "count"]);
console.log(
  "Election operator: immutable close, external shares, explicit rehearsal, substituted signed rows refused",
);
