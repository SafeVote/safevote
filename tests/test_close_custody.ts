// The ledger compares opaque bytes. The integration tests run Lean on the
// real voting statements and signatures before offering a candidate here.
import assert from "node:assert/strict";
import {
  advanceClose,
  checkClosePrimary,
  copyClose,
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
const rival = { ...voting, response: Buffer.of(5, 7) };
const alternate = Buffer.of(1, 9);
const steps: CloseAction[] = [
  { kind: "begin", stage: "freeze", request: freeze.request },
  { kind: "retain", stage: "freeze", ...freeze },
  { kind: "acknowledge", stage: "freeze", ...freeze },
  { kind: "begin", stage: "voting", request: voting.request },
  { kind: "retain", stage: "voting", ...voting },
  { kind: "acknowledge", stage: "voting", ...voting },
];
for (const unavailable of [open, intent, fenced])
  assert.throws(() => initialClose(unavailable), mismatch);
const start = initialClose(frozen);
const states = [start];
let current = start;
for (const step of steps) {
  const before = copyClose(current);
  const next = advanceClose(current, frozen, step);
  assert.equal(next.serial, states.length);
  assert.deepEqual(current, before);
  assert(!sameClose(current, next));
  states.push(next);
  current = next;
}
const [, freezeStarted, , freezeAcked, requested, chosen, complete] = states;
assert(freezeStarted && freezeAcked && requested && chosen && complete);
assert.deepEqual(complete.freeze, { ...freeze, acknowledged: true });
assert.deepEqual(complete.voting, { ...voting, acknowledged: true });
assert.equal(start.serial, 0);

const empty = { freeze: null, voting: null };
const first = { freeze, voting: null };
const both = { freeze, voting };
// A chosen response may still be missing from the primary until ack. A
// primary row before choice or missing after ack is never repairable here.
for (const state of states) {
  const before = copyClose(state);
  for (const [primary, permitted] of [
    [empty, [0, 1, 2]],
    [first, [2, 3, 4, 5]],
    [both, [5, 6]],
    [{ freeze: null, voting }, []],
    [{ freeze: { ...freeze, request: alternate }, voting: null }, []],
    [{ freeze, voting: { ...voting, request: alternate } }, []],
    [{ freeze, voting: rival }, []],
  ] as const) {
    const check = () => checkClosePrimary(state, frozen, primary);
    if (permitted.some((serial) => serial === state.serial)) check();
    else assert.throws(check, mismatch);
  }
  // Replaying any completed transition must return the full latest state.
  // A skipped transition cannot be used to get ahead of an acknowledgement.
  for (const [index, step] of steps.entries()) {
    const apply = () => advanceClose(state, frozen, step);
    if (index < state.serial) assert.deepEqual(apply(), state);
    if (index > state.serial) assert.throws(apply, mismatch);
    if (state[step.stage])
      assert.throws(() => advanceClose(state, frozen, { ...step, request: alternate }), mismatch);
  }
  const candidate = () => guardCloseCandidate(state, frozen, voting.request);
  if (state.serial >= 4) candidate();
  else assert.throws(candidate, mismatch);
  assert.throws(() => guardCloseCandidate(state, frozen, alternate), mismatch);
  const sign = () => guardCloseSigning(state, frozen, voting.request);
  if (state.serial === 4) sign();
  else assert.throws(sign, mismatch);
  assert.throws(() => guardCloseSigning(state, frozen, alternate), mismatch);
  assert.deepEqual(state, before);
}

// Two randomized replies to one request may be in flight. Compare at the
// same serial and require a delayed loser to use the winner even after ack.
const late = { kind: "retain", stage: "voting", ...rival } as const;
const fork = advanceClose(requested, frozen, late);
assert.equal(fork.serial, chosen.serial);
assert(!sameClose(fork, chosen));
for (const state of [chosen, complete]) {
  const winner = advanceClose(state, frozen, late);
  assert.deepEqual(winner, state);
  assert.deepEqual(winner.voting?.response, voting.response);
  assert.throws(() => advanceClose(state, frozen, { ...late, kind: "acknowledge" }), mismatch);
  winner.voting?.response?.fill(0);
  assert.deepEqual(state.voting?.response, voting.response);
}
assert.deepEqual(advanceClose(fork, frozen, { ...late, ...voting }), fork);

for (const stopped of [
  open,
  intent,
  fenced,
  { ...frozen, writer: "sv_other" },
  { ...frozen, pins: { ...pins, election: pins.definition } },
  { ...frozen, head: { ...head, size: head.size + 1 } },
]) {
  assert.throws(() => guardCloseSigning(requested, stopped, voting.request), mismatch);
  assert.throws(() => guardCloseCandidate(requested, stopped, voting.request), mismatch);
  assert.throws(() => advanceClose(requested, stopped, late), mismatch);
  assert.throws(
    () => advanceClose(chosen, stopped, { ...late, ...voting, kind: "acknowledge" }),
    mismatch,
  );
  assert.throws(() => checkClosePrimary(complete, stopped, both), mismatch);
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
const extra = { ...both, canvass: voting };
assert.throws(() => checkClosePrimary(complete, frozen, extra), invalid);
// @ts-expect-error A canvass signature is outside the two-stage ledger.
reject(complete, { kind: "begin", stage: "canvass", request: voting.request });
// @ts-expect-error An unknown command cannot default to acknowledgement.
reject(chosen, { ...late, kind: "finish" });
// @ts-expect-error A retained winner always needs bytes.
reject(requested, { kind: "retain", stage: "voting", request: voting.request });
assert.throws(
  () =>
    checkClosePrimary(complete, frozen, {
      ...both,
      freeze: { ...freeze, response: Buffer.of(2) },
    }),
  invalid,
);
assert.equal(freezeRequestLimit, 16 * 1024 * 1024 + 1024);
assert.equal(votingRequestLimit, 1024 * 1024 + 1024);
assert.equal(votingResponseLimit, 1024 * 1024 + 65535 + 8);
for (const [state, stage, limit] of [
  [start, "freeze", freezeRequestLimit],
  [freezeAcked, "voting", votingRequestLimit],
] as const) {
  const exact = { kind: "begin", stage, request: Buffer.alloc(limit) } as const;
  assert.equal(advanceClose(state, frozen, exact)[stage]?.request.length, limit);
  reject(state, { ...exact, request: Buffer.alloc(0) });
  reject(state, { ...exact, request: Buffer.alloc(limit + 1) });
}
for (const bad of [Buffer.alloc(0), Buffer.of(0), Buffer.of(1, 0)])
  reject(freezeStarted, {
    kind: "retain",
    stage: "freeze",
    request: freeze.request,
    response: bad,
  });
assert.equal(
  advanceClose(requested, frozen, { ...late, response: Buffer.alloc(votingResponseLimit) }).voting
    ?.response?.length,
  votingResponseLimit,
);
for (const bad of [Buffer.alloc(0), Buffer.alloc(votingResponseLimit + 1)])
  reject(requested, { ...late, response: bad });
for (const damaged of [
  { ...complete, serial: 5 },
  { ...complete, freeze: null },
  { ...complete, voting: { ...voting, response: null, acknowledged: true } },
  { ...complete, freeze: { ...freeze, acknowledged: false }, serial: 5 },
  { ...start, voting: complete.voting, serial: 3 },
])
  assert.throws(() => copyClose(damaged), invalid);
console.log(
  "Close custody checked stage order, exact replay, competing replies and primary rollback.",
);
