// The caller has already authenticated the target head and checked the
// cutoff. Only the freeze phases and matching copies are exercised here.
import assert from "node:assert/strict";
import {
  advanceCustody,
  checkCustody,
  checkFreezeRetry,
  copyCustody,
  guardFreeze,
  guardRelease,
  guardSigning,
  initialCustody,
  sameCustody,
} from "../remote/format2/reservation-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const prior = { size: 11, root: "03".repeat(32) };
const head = { size: 12, root: "04".repeat(32) };
const original = "sv_original";
const writer = "sv_current";
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };
const first = initialCustody(pins, original, prior);
const reservation = { position: prior.size, payload: Buffer.of(1), credential: Buffer.alloc(0) };
const busy = advanceCustody(first, { kind: "reserve", reservation });
assert.throws(() => advanceCustody(busy, { kind: "begin-freeze", head: prior }), mismatch);
assert.throws(() => guardFreeze(busy, pins, original, prior, "open"), mismatch);
assert.throws(() => checkFreezeRetry(busy, pins, original, prior, false, false), mismatch);

const drained = advanceCustody(busy, { kind: "acknowledge", reservation, head });
const open = advanceCustody(advanceCustody(drained, { kind: "fence" }), {
  kind: "promote",
  writer,
  head,
  pending: null,
});
guardRelease(open, pins, writer, head);
const begin = { kind: "begin-freeze", head } as const;
const ack = { kind: "acknowledge-freeze", head } as const;
assert.throws(() => advanceCustody(open, ack), mismatch);
const intent = advanceCustody(open, begin);
const frozen = advanceCustody(intent, ack);
assert.deepEqual(intent, { ...open, freeze: "intent", serial: 5 });
assert.deepEqual(frozen, { ...open, freeze: "frozen", serial: 6 });
assert.equal(open.freeze, "open");
assert.throws(() => advanceCustody(intent, begin), mismatch);
assert.throws(() => advanceCustody(frozen, ack), mismatch);

// A retry compares markers without issuing a duplicate mutation. In
// particular a retained freeze plus an open primary indicates rollback.
for (const [state, allowed] of [
  [open, ["00"]],
  [intent, ["00", "10", "11"]],
  [frozen, ["11"]],
] as const) {
  const before = copyCustody(state);
  for (const primary of [false, true]) {
    for (const retained of [false, true]) {
      const retry = () => checkFreezeRetry(state, pins, writer, head, primary, retained);
      const markers = Number(primary).toString() + Number(retained);
      if (allowed.some((pair) => pair === markers)) retry();
      else assert.throws(retry, mismatch);
    }
  }
  guardFreeze(state, pins, writer, head, state.freeze);
  for (const phase of ["open", "intent", "frozen"] as const)
    if (phase !== state.freeze)
      assert.throws(() => guardFreeze(state, pins, writer, head, phase), mismatch);
  assert.throws(() => guardFreeze(state, pins, original, head, state.freeze), mismatch);
  assert.throws(() => guardFreeze(state, pins, writer, prior, state.freeze), mismatch);
  for (const wrong of [
    { ...pins, election: pins.definition },
    { ...pins, definition: pins.election },
  ])
    assert.throws(() => guardFreeze(state, wrong, writer, head, state.freeze), mismatch);
  assert(sameCustody(state, before));

  const stopped = advanceCustody(state, { kind: "fence" });
  assert.deepEqual(stopped, { ...before, fenced: true, serial: before.serial + 1 });
  assert.throws(() => guardFreeze(stopped, pins, writer, head, state.freeze), mismatch);
  assert.throws(() => advanceCustody(stopped, begin), mismatch);
  assert.throws(() => advanceCustody(stopped, ack), mismatch);
  if (state.freeze !== "open")
    assert.throws(
      () => advanceCustody(stopped, { kind: "promote", writer: "sv_next", head, pending: null }),
      mismatch,
    );
}

checkCustody(open, pins, writer, head, null);
checkCustody(frozen, pins, writer, head, null, true);
assert.throws(() => checkCustody(open, pins, writer, head, null, true), mismatch);
assert.throws(() => checkCustody(intent, pins, writer, head, null, true), mismatch);
const next = { ...reservation, position: head.size };
for (const state of [intent, frozen]) {
  assert.throws(() => checkCustody(state, pins, writer, head, null), mismatch);
  assert.throws(() => advanceCustody(state, { kind: "reserve", reservation: next }), mismatch);
  assert.throws(() => guardSigning(state, pins, writer, head, next), mismatch);
  assert.throws(() => guardRelease(state, pins, writer, head), mismatch);
  assert.throws(() => copyCustody({ ...state, pending: next, serial: state.serial + 1 }), invalid);
  assert.throws(() => copyCustody({ ...state, serial: state.serial - 1 }), invalid);
}
for (const different of [
  { ...head, root: prior.root },
  { ...head, size: prior.size },
]) {
  assert.throws(() => advanceCustody(open, { ...begin, head: different }), mismatch);
  assert.throws(() => advanceCustody(intent, { ...ack, head: different }), mismatch);
  assert.throws(() => checkFreezeRetry(intent, pins, writer, different, true, true), mismatch);
}
// Two serial increments can also describe an append. Compare phase explicitly.
assert(!sameCustody(frozen, { ...frozen, freeze: "open" }));
assert.throws(() => copyCustody({ ...first, freeze: "frozen" }), invalid);
for (const freeze of [undefined, null, "closed", 0]) {
  // @ts-expect-error Check the untyped storage boundary.
  assert.throws(() => copyCustody({ ...open, freeze }), invalid);
}
console.log(
  "Custody freeze retries required the exact writer, drained head and compatible markers.",
);
