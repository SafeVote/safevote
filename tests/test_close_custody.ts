// The ledger compares opaque bytes. The integration tests run Lean on the
// real statements and signatures before offering a candidate here.
import assert from "node:assert/strict";
import {
  advanceClose,
  checkClosePrimary,
  closeStages,
  copyClose,
  copyClosePrimary,
  emptyClosePrimary,
  requestLimit,
  responseLimit,
  freezeRequestLimit,
  guardCloseCandidate,
  guardCloseSigning,
  initialClose,
  sameClose,
  votingRequestLimit,
  votingResponseLimit,
  type CloseAction,
  type CloseState,
} from "../remote/format2/close-custody.ts";
import { frame } from "../remote/format2/recording.ts";
import { advanceCustody, initialCustody } from "../remote/format2/reservation-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const open = initialCustody(pins, "sv_first", head);
const intent = advanceCustody(open, { kind: "begin-freeze", head });
const frozen = advanceCustody(intent, { kind: "acknowledge-freeze", head });
const fenced = advanceCustody(frozen, { kind: "fence" });
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };
const freeze = { request: Buffer.of(1, 2), response: Buffer.of(1) };
const voting = { request: Buffer.of(3, 4), response: Buffer.of(5, 6) };
const canvass = { request: Buffer.of(7, 8), response: Buffer.of(9, 10) };
const witness = { request: Buffer.of(11, 12), response: Buffer.of(13, 14) };
const guardians = { request: Buffer.of(15, 16), response: Buffer.of(17, 18) };
function countRequest(statements: Buffer[], contextSize = 1) {
  return Buffer.concat([
    frame(Buffer.alloc(contextSize)),
    frame(Buffer.from("counts")),
    frame(Buffer.concat(statements.map((message) => frame(message)))),
  ]);
}
function countPair(entry: Buffer, body: Buffer) {
  return Buffer.concat([frame(entry), frame(body)]);
}
const city = countPair(Buffer.of(21), Buffer.of(22));
const library = countPair(Buffer.of(23), Buffer.of(24));
const competing = countPair(Buffer.of(25), Buffer.of(26));
const counts = {
  request: countRequest([Buffer.of(19), Buffer.of(20)]),
  response: Buffer.concat([city, library]),
};
function append(index: number, response: Buffer, request = counts.request): CloseAction {
  return { kind: "append", stage: "counts", request, index, response };
}
function alternateFor(stage: string) {
  return stage === "counts" ? countRequest([Buffer.of(19), Buffer.of(99)]) : alternate;
}
const countWitness = { request: Buffer.of(23, 24), response: Buffer.of(25, 26) };
const closed = { freeze, voting, canvass, "close-witness": witness };
const full = { ...closed, guardians, counts, "count-witness": countWitness };
assert.deepEqual(closeStages, [
  "freeze",
  "voting",
  "canvass",
  "close-witness",
  "guardians",
  "counts",
  "count-witness",
]);
const alternate = Buffer.of(1, 9);
const steps: CloseAction[] = closeStages.flatMap<CloseAction>((stage) => [
  { kind: "begin", stage, request: full[stage].request },
  { kind: "retain", stage, ...full[stage] },
  { kind: "acknowledge", stage, ...full[stage] },
]);
for (const unavailable of [open, intent, fenced])
  assert.throws(() => initialClose(unavailable), mismatch);
const start = initialClose(frozen);
const states = [start];
let current = start;
for (const step of steps) {
  const before = copyClose(current);
  let prior = current;
  if (step.stage === "counts" && step.kind === "retain") {
    prior = advanceClose(prior, frozen, append(0, city));
    prior = advanceClose(prior, frozen, append(1, library));
  }
  const next = advanceClose(prior, frozen, step);
  assert.equal(next.serial, states.length);
  assert.deepEqual(current, before);
  assert(!sameClose(current, next));
  states.push(next);
  current = next;
}
function at(serial: number) {
  const state = states[serial];
  assert(state && state.serial === serial);
  return state;
}
const freezeStarted = at(1),
  freezeAcked = at(3),
  requested = at(4),
  chosen = at(5),
  complete = at(21);
assert.equal(states.length, 22);
for (const stage of closeStages)
  assert.deepEqual(complete[stage], { ...full[stage], acknowledged: true });
assert.equal(start.serial, 0);

// All 128 subsets of primary rows at all 22 ledger positions.
// A retained winner can be missing until acknowledged. No holes are valid.
const counting = at(16);
const partial = advanceClose(counting, frozen, append(0, city));
const filled = advanceClose(partial, frozen, append(1, library));
const permitted = new Map<number, number[]>([
  [0, [0, 1, 2]],
  [1, [2, 3, 4, 5]],
  [3, [5, 6, 7, 8]],
  [7, [8, 9, 10, 11]],
  [15, [11, 12, 13, 14]],
  [31, [14, 15, 16, 17]],
  [63, [17, 18, 19, 20]],
  [127, [20, 21]],
]);
for (let mask = 0; mask < 128; mask++) {
  const primary = emptyClosePrimary();
  for (const [index, stage] of closeStages.entries()) {
    if (mask & (1 << index)) primary[stage] = full[stage];
  }
  const allowed = permitted.get(mask);
  if (allowed) assert.deepEqual(copyClosePrimary(primary), primary);
  else assert.throws(() => copyClosePrimary(primary), invalid);
  for (const state of [...states, partial, filled]) {
    const check = () => checkClosePrimary(state, frozen, primary);
    if (allowed?.includes(state.serial)) check();
    else assert.throws(check, mismatch);
  }
}
for (const state of states) {
  const before = copyClose(state);
  // Replaying any completed transition must return the full latest state.
  // A skipped transition cannot be used to get ahead of an acknowledgement.
  for (const [index, step] of steps.entries()) {
    const apply = () => advanceClose(state, frozen, step);
    if (index < state.serial) assert.deepEqual(apply(), state);
    if (index > state.serial) assert.throws(apply, mismatch);
    if (state[step.stage])
      assert.throws(
        () => advanceClose(state, frozen, { ...step, request: alternateFor(step.stage) }),
        mismatch,
      );
  }
  for (const [index, stage] of closeStages.entries()) {
    if (stage === "freeze") continue;
    const { request } = full[stage];
    const first = 3 * index + 1;
    const candidate = () => guardCloseCandidate(state, frozen, request, stage);
    if (state.serial >= first) candidate();
    else assert.throws(candidate, mismatch);
    assert.throws(() => guardCloseCandidate(state, frozen, alternateFor(stage), stage), mismatch);
    const sign = () => guardCloseSigning(state, frozen, request, stage);
    if (state.serial === first) sign();
    else assert.throws(sign, mismatch);
    assert.throws(() => guardCloseSigning(state, frozen, alternateFor(stage), stage), mismatch);
  }
  assert.deepEqual(state, before);
}
guardCloseSigning(requested, frozen, voting.request);
guardCloseCandidate(chosen, frozen, voting.request);
assert.throws(() => guardCloseSigning(freezeStarted, frozen, freeze.request, "freeze"), invalid);
assert.throws(() => guardCloseCandidate(freezeStarted, frozen, freeze.request, "freeze"), invalid);

for (const [index, stage] of closeStages.entries()) {
  const pair = full[stage];
  const badRequest = { ...full, [stage]: { ...pair, request: alternateFor(stage) } };
  assert.throws(() => checkClosePrimary(complete, frozen, badRequest), mismatch);
  if (stage === "freeze") continue;
  const asking = at(3 * index + 1);
  const retained = at(3 * index + 2);
  const rival = {
    ...pair,
    response: stage === "counts" ? Buffer.concat([competing, library]) : Buffer.of(99),
  };
  assert.throws(() => checkClosePrimary(complete, frozen, { ...full, [stage]: rival }), mismatch);
  // Two valid replies can be in flight. A delayed loser must use the
  // retained winner, even after later stages have already finished.
  const late = { kind: "retain", stage, ...rival } as const;
  const alternative =
    stage === "counts"
      ? advanceClose(advanceClose(asking, frozen, append(0, competing)), frozen, append(1, library))
      : asking;
  const fork = advanceClose(alternative, frozen, late);
  assert.equal(fork.serial, retained.serial);
  assert(!sameClose(fork, retained));
  for (const state of states.slice(retained.serial)) {
    const winner = advanceClose(state, frozen, late);
    assert.deepEqual(winner, state);
    assert.deepEqual(winner[stage]?.response, pair.response);
    assert.throws(() => advanceClose(state, frozen, { ...late, kind: "acknowledge" }), mismatch);
    winner[stage]?.response?.fill(0);
    assert.deepEqual(state[stage]?.response, pair.response);
  }
  assert.deepEqual(advanceClose(fork, frozen, { ...late, ...pair }), fork);
  for (const stopped of [
    open,
    intent,
    fenced,
    { ...frozen, writer: "sv_other" },
    { ...frozen, pins: { ...pins, election: pins.definition } },
    { ...frozen, head: { ...head, size: head.size + 1 } },
  ]) {
    assert.throws(() => guardCloseSigning(asking, stopped, pair.request, stage), mismatch);
    assert.throws(() => guardCloseCandidate(asking, stopped, pair.request, stage), mismatch);
    assert.throws(() => advanceClose(asking, stopped, late), mismatch);
    assert.throws(
      () => advanceClose(retained, stopped, { kind: "acknowledge", stage, ...pair }),
      mismatch,
    );
    assert.throws(() => checkClosePrimary(complete, stopped, full), mismatch);
  }
}

// Neither caller-owned buffers nor a mutable detached snapshot can rewrite
// the exact predecessor bytes or substitute another response at replay.
const request = Buffer.from(voting.request);
const response = Buffer.from(voting.response);
const pending = advanceClose(freezeAcked, frozen, { kind: "begin", stage: "voting", request });
const saved = advanceClose(pending, frozen, { kind: "retain", stage: "voting", request, response });
request.fill(0);
response.fill(0);
assert.deepEqual(pending, requested);
assert.deepEqual(saved, chosen);
const detached = copyClose(saved);
assert(sameClose(detached, saved));
detached.pins.definition = pins.election;
detached.head.size++;
detached.freeze?.request.fill(0);
detached.voting?.response?.fill(0);
assert(!sameClose(detached, saved));
assert.deepEqual(saved, chosen);
assert.deepEqual(freezeAcked.freeze, { ...freeze, acknowledged: true });

function reject(state: CloseState, action: CloseAction) {
  assert.throws(() => advanceClose(state, frozen, action), invalid);
}
// Untyped storage and command boundaries must not accept an unimplemented
// stage, an absent pair, or an operation outside the transition table.
const extra = { ...full, "count-0": voting };
assert.throws(() => checkClosePrimary(complete, frozen, extra), invalid);
// @ts-expect-error Two-stage primary records cannot represent the close.
assert.throws(() => copyClosePrimary({ freeze, voting }), invalid);
// @ts-expect-error A close-only primary cannot represent the count stages.
assert.throws(() => copyClosePrimary(closed), invalid);
// @ts-expect-error Individual contest rows cannot be retained separately.
reject(complete, { kind: "begin", stage: "count-0", request: counts.request });
// @ts-expect-error An unknown command cannot default to acknowledgement.
reject(chosen, { ...voting, stage: "voting", kind: "finish" });
// @ts-expect-error A retained winner always needs bytes.
reject(requested, { kind: "retain", stage: "voting", request: voting.request });
assert.throws(
  () =>
    checkClosePrimary(complete, frozen, { ...full, freeze: { ...freeze, response: Buffer.of(2) } }),
  invalid,
);
const snapshot = copyClosePrimary(full);
snapshot.canvass?.request.fill(0);
snapshot["close-witness"]?.response.fill(0);
snapshot.guardians?.request.fill(0);
snapshot.counts?.response.fill(0);
snapshot["count-witness"]?.response.fill(0);
checkClosePrimary(complete, frozen, full);
assert.equal(freezeRequestLimit, 16 * 1024 * 1024 + 1024);
assert.equal(votingRequestLimit, 1024 * 1024 + 1024);
assert.equal(votingResponseLimit, 1024 * 1024 + 65535 + 8);
assert.deepEqual(closeStages.map(requestLimit), [
  freezeRequestLimit,
  votingRequestLimit,
  votingRequestLimit,
  318 + 1024,
  16 * 1024 * 1024 + 1024,
  16 * 1024 * 1024 + 1024,
  318 + 1024,
]);
assert.deepEqual(closeStages.map(responseLimit), [
  1,
  votingResponseLimit,
  votingResponseLimit,
  1024 * 1024,
  16 * 1024 * 1024,
  16 * 1024 * 1024,
  1024 * 1024,
]);
for (const [index, stage] of closeStages.entries()) {
  const state = at(3 * index);
  const limit = requestLimit(stage);
  if (stage === "counts") continue;
  const exact = { kind: "begin", stage, request: Buffer.alloc(limit) } as const;
  assert.equal(advanceClose(state, frozen, exact)[stage]?.request.length, limit);
  reject(state, { ...exact, request: Buffer.alloc(0) });
  reject(state, { ...exact, request: Buffer.alloc(limit + 1) });
  const asking = at(3 * index + 1);
  const length = responseLimit(stage);
  const retain = {
    kind: "retain",
    stage,
    request: full[stage].request,
    response: Buffer.alloc(length, 1),
  } as const;
  assert.equal(advanceClose(asking, frozen, retain)[stage]?.response?.length, length);
  reject(asking, { ...retain, response: Buffer.alloc(0) });
  reject(asking, { ...retain, response: Buffer.alloc(length + 1) });
}
// The stage serial advances only when the complete verified batch wins.
// Different progress at the same serial must not compare equal for CAS.
assert.equal(partial.serial, 16);
assert.equal(filled.serial, 16);
assert(!sameClose(counting, partial));
assert(!sameClose(partial, filled));
assert(!sameClose(partial, advanceClose(counting, frozen, append(0, competing))));
assert.deepEqual(filled.countPrefix, [city, library]);
assert.deepEqual(at(17).countPrefix, []);
guardCloseSigning(partial, frozen, counts.request, "counts");
assert.throws(() => guardCloseSigning(filled, frozen, counts.request, "counts"), mismatch);
const retainBatch = { kind: "retain", stage: "counts", ...counts } as const;
for (const state of [counting, partial])
  assert.throws(() => advanceClose(state, frozen, retainBatch), mismatch);
assert.throws(
  () => advanceClose(filled, frozen, { ...retainBatch, response: Buffer.concat([library, city]) }),
  mismatch,
);
assert.deepEqual(advanceClose(filled, frozen, retainBatch), at(17));
assert.deepEqual(
  advanceClose(partial, frozen, { kind: "begin", stage: "counts", request: counts.request }),
  partial,
);
assert.throws(() => advanceClose(partial, fenced, append(1, library)), mismatch);
for (const [state, index] of [
  [at(15), 0],
  [counting, 1],
  [partial, 0],
  [filled, 2],
  [at(17), 0],
  [complete, 0],
] as const)
  assert.throws(() => advanceClose(state, frozen, append(index, city)), mismatch);
assert.throws(
  () => advanceClose(partial, frozen, append(1, library, alternateFor("counts"))),
  mismatch,
);
for (const index of [-1, 1.5, NaN]) reject(partial, append(index, library));
const caller = Buffer.from(city);
const firstPair = advanceClose(counting, frozen, append(0, caller));
caller.fill(0);
assert(sameClose(firstPair, partial));
copyClose(firstPair).countPrefix[0]?.fill(0);
assert.deepEqual(firstPair.countPrefix, [city]);
for (const pair of [
  Buffer.alloc(0),
  Buffer.alloc(8),
  city.subarray(0, -1),
  Buffer.concat([city, Buffer.of(0)]),
  counts.response,
  countPair(Buffer.alloc(65536), Buffer.of(1)),
]) {
  reject(counting, append(0, pair));
  assert.throws(() => copyClose({ ...counting, countPrefix: [pair] }), invalid);
}
for (const state of [at(15), at(17), complete])
  assert.throws(() => copyClose({ ...state, countPrefix: [city] }), invalid);
assert.throws(() => copyClose({ ...filled, countPrefix: [city, library, city] }), invalid);
const sparse: Buffer[] = [];
sparse.length = 1;
assert.throws(() => copyClose({ ...filled, countPrefix: sparse }), invalid);
assert.throws(() => copyClosePrimary({ ...full, counts: { ...counts, response: city } }), invalid);

const beginCounts = { kind: "begin", stage: "counts" } as const;
const prior = at(15);
const emptyStatement = Buffer.concat([
  frame(Buffer.of(1)),
  frame(Buffer.from("counts")),
  frame(Buffer.alloc(4)),
]);
const otherLabel = Buffer.from(counts.request);
otherLabel.write("voting", 9);
for (const bad of [
  Buffer.alloc(0),
  Buffer.alloc(requestLimit("counts") + 1),
  counts.request.subarray(0, -1),
  Buffer.concat([counts.request, Buffer.of(0)]),
  emptyStatement,
  otherLabel,
  countRequest(Array<Buffer>(257).fill(Buffer.of(1))),
])
  reject(prior, { ...beginCounts, request: bad });
const single = countRequest([Buffer.of(1)]);
const one = advanceClose(prior, frozen, { ...beginCounts, request: single });
const ready = advanceClose(one, frozen, append(0, city, single));
assert.equal(
  advanceClose(ready, frozen, { ...retainBatch, request: single, response: city }).serial,
  17,
);
const many = countRequest(Array<Buffer>(256).fill(Buffer.of(1)));
const maxState = advanceClose(prior, frozen, { ...beginCounts, request: many });
const all = Array<Buffer>(256).fill(city);
const last = advanceClose(
  { ...maxState, countPrefix: all.slice(1) },
  frozen,
  append(255, city, many),
);
assert.deepEqual(
  advanceClose(last, frozen, { ...retainBatch, request: many, response: Buffer.concat(all) })
    .countPrefix,
  [],
);

// Context frame, stage frame and outer size word occupy exactly 1024 bytes.
const packet = 16 * 1024 * 1024;
const maxRequest = countRequest([Buffer.alloc(packet - 4)], 1006);
assert.equal(maxRequest.length, requestLimit("counts"));
assert.equal(advanceClose(prior, frozen, { ...beginCounts, request: maxRequest }).serial, 16);
reject(prior, { ...beginCounts, request: countRequest([Buffer.of(1)], 1007) });
const maxPair = countPair(Buffer.alloc(65535), Buffer.alloc(packet - city.length - 8 - 65535));
const exactFill = advanceClose(partial, frozen, append(1, maxPair));
const exactBatch = Buffer.concat([city, maxPair]);
assert.equal(exactBatch.length, packet);
assert.equal(advanceClose(exactFill, frozen, { ...retainBatch, response: exactBatch }).serial, 17);
reject(partial, append(1, countPair(Buffer.of(1), Buffer.alloc(packet - city.length - 8))));
reject(filled, { ...retainBatch, response: Buffer.alloc(packet + 1) });
reject(filled, { ...retainBatch, response: Buffer.alloc(0) });
reject(freezeStarted, {
  kind: "retain",
  stage: "freeze",
  request: freeze.request,
  response: Buffer.of(0),
});
for (const damaged of [
  { ...complete, serial: 20 },
  { ...complete, freeze: null, serial: 18 },
  { ...complete, voting: { ...voting, response: null, acknowledged: true } },
  { ...complete, freeze: { ...freeze, acknowledged: false }, serial: 20 },
  { ...start, voting: complete.voting, serial: 3 },
  { ...complete, canvass: null, serial: 18 },
  { ...complete, canvass: { ...canvass, acknowledged: false }, serial: 20 },
  { ...complete, "close-witness": { ...witness, response: null, acknowledged: true } },
  { ...complete, guardians: null, serial: 18 },
  { ...complete, guardians: { ...guardians, acknowledged: false }, serial: 20 },
  { ...complete, counts: null, serial: 18 },
  { ...complete, counts: { ...counts, acknowledged: false }, serial: 20 },
  { ...complete, "count-witness": { ...countWitness, response: null, acknowledged: true } },
])
  assert.throws(() => copyClose(damaged), invalid);
console.log(
  "Close custody compared 22 ledger states with all 128 primary row subsets and checked competing replies.",
);
