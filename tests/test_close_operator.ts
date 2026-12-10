// Compare the native producer and its transport adapter with an independent,
// already signed history. Neither checkpoint from Lean may skip a row.
import assert from "node:assert/strict";
import { readNote } from "./reference/log.ts";
import {
  checkClose,
  checkCount,
  prepareCanvassClose,
  prepareVotingClose,
  proposeClose,
  proposeCount,
} from "../remote/format2/close.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { frameElection, tallyFixture } from "./tally-fixture.ts";
import { decode, encode } from "./reference/cbor.ts";

const fields = definitionLines("tests/fixtures/tally.txt");
const raw = (index: number) => item(fields, index);
const { pin, election, valid } = tallyFixture();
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
const signed = (entry: number, body = entry + 1) => ({ entry: raw(entry), body: raw(body) });
const voting = signed(38, 43);
const canvass = signed(96);
const result = signed(103);
const limits = { depth: 16, size: 1024 * 1024 };
function unsigned(body: Buffer) {
  const read = decode(limits, body);
  assert(read.ok);
  const v = read.value;
  assert(typeof v !== "string" && typeof v !== "bigint" && !(v instanceof Uint8Array));
  const packed = encode(limits, v.slice(0, -1));
  assert(packed.ok);
  return Buffer.from(packed.bytes);
}
assert.deepEqual(await prepareVotingClose(pins, history), unsigned(voting.body));
assert.deepEqual(await prepareCanvassClose(pins, history, voting), unsigned(canvass.body));
assert.deepEqual(
  await proposeClose(pins, history, voting, canvass),
  Buffer.from(readNote(raw(95)).text),
);
const closed = await checkClose(pins, history, voting, canvass, raw(95));
assert.deepEqual(
  closed,
  frameElection(raw, { canvass: 95, checkpoint: 95, end: [38, 96], bodies: [43, 97], counts: [] }),
);
assert.deepEqual(await proposeCount(pins, closed, [result]), Buffer.from(readNote(raw(102)).text));
assert.deepEqual(await checkCount(pins, closed, raw(102), [result]), valid);
await assert.rejects(prepareCanvassClose(pins, history, canvass), /close.order/);
await assert.rejects(checkClose(pins, history, voting, canvass, raw(102)), /log.checkpoint/);
await assert.rejects(checkCount(pins, closed, raw(95), [result]), /log.checkpoint/);
await assert.rejects(proposeCount(pins, closed, [signed(106)]), /tally.combine/);
await assert.rejects(checkCount(pins, closed, raw(105), [signed(106)]), /tally.combine/);
await assert.rejects(proposeCount(pins, closed, [result, result]), /row.duplicate/);
await assert.rejects(proposeCount(pins, closed, []), /limits.exceeded/);
await assert.rejects(prepareVotingClose(pins, Buffer.alloc(0)), /limits.exceeded/);
console.log(
  "Reconstructed the signed closes and exact witnessed tally. Refused wrong notes, duplicate rows and a signed false count.",
);
