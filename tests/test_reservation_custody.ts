// Exercise the custody policy on detached observations. The storage tests
// cover interrupted writes and stale snapshots at the compare-and-swap boundary.
import assert from "node:assert/strict";
import {
  advanceCustody,
  checkCustody,
  copyCustody,
  guardRelease,
  guardSigning,
  initialCustody,
  sameCustody,
  type CustodyState,
  type Reservation,
} from "../remote/format2/reservation-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const writer = "sv_first";
const successor = "sv_second";
const head = { size: 12, root: "03".repeat(32) };
const next = { size: 13, root: "04".repeat(32) };
const slot: Reservation = {
  position: head.size,
  payload: Buffer.from([0, 1, 2]),
  credential: Buffer.from([3, 4]),
};
const rivals = [
  { ...slot, payload: Buffer.from([0, 1, 9]) },
  { ...slot, credential: Buffer.from([3, 9]) },
  // Concatenating the fields would make this rival indistinguishable.
  { ...slot, payload: Buffer.from([0, 1]), credential: Buffer.from([2, 3, 4]) },
];
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };

const initial = initialCustody(pins, writer, head);
assert.equal(initial.serial, 0);
assert.equal(initial.pending, null);
checkCustody(initial, pins, writer, head, null);
for (const position of [head.size - 1, head.size + 1])
  assert.throws(
    () => advanceCustody(initial, { kind: "reserve", reservation: { ...slot, position } }),
    mismatch,
  );
const request = {
  ...slot,
  payload: Buffer.from(slot.payload),
  credential: Buffer.from(slot.credential),
};
const reserved = advanceCustody(initial, { kind: "reserve", reservation: request });
request.payload.fill(0);
request.credential.fill(0);
assert.equal(initial.pending, null);
assert.equal(reserved.serial, 1);
assert.deepEqual(reserved.pending, slot);
assert(!sameCustody(initial, reserved));

// Both observations are from second 150. Restoring the earlier backup
// loses a reservation without moving either the clock or the history.
const backup = { head: initial.head, high: 150, pending: initial.pending };
const live = { head: reserved.head, high: 150, pending: reserved.pending };
assert.deepEqual(backup, { ...live, pending: null });
assert.throws(() => checkCustody(reserved, pins, writer, backup.head, backup.pending), mismatch);
checkCustody(reserved, pins, writer, live.head, live.pending);
assert.throws(() => checkCustody(initial, pins, writer, head, slot), mismatch);
assert.throws(() => checkCustody(reserved, pins, successor, head, slot), mismatch);
for (const other of [
  { ...pins, definition: pins.election },
  { ...pins, election: pins.definition },
])
  assert.throws(() => checkCustody(reserved, other, writer, head, slot), mismatch);

// A detached read after restart must authorize exactly the retained bytes.
const reopened = copyCustody(reserved);
assert(sameCustody(reopened, reserved));
assert(reopened.pending);
reopened.pending.payload.fill(0);
reopened.pending.credential.fill(0);
assert(!sameCustody(reopened, reserved));
assert.deepEqual(reserved.pending, slot);
for (const rival of rivals) {
  assert.throws(() => checkCustody(reserved, pins, writer, head, rival), mismatch);
  assert.throws(() => advanceCustody(reserved, { kind: "reserve", reservation: rival }), mismatch);
  assert.throws(
    () => advanceCustody(reserved, { kind: "acknowledge", reservation: rival, head: next }),
    mismatch,
  );
}

// Absence of evidence from the authority cannot substitute for an attested
// empty position. These values cross the untyped boundary on a failed read.
for (const missing of [undefined, null, {}, { ...initial, pending: undefined }]) {
  // @ts-expect-error Simulate a malformed response from an untyped adapter.
  const unknown: CustodyState = missing;
  assert.throws(() => checkCustody(unknown, pins, writer, head, null), invalid);
  assert.throws(() => guardSigning(unknown, pins, writer, head, slot), invalid);
  assert.throws(() => guardRelease(unknown, pins, writer, head), invalid);
}
assert.throws(
  // @ts-expect-error An untyped caller cannot request a signature for an empty slot.
  () => guardSigning(initial, pins, writer, head, null),
  invalid,
);
assert.throws(() => guardSigning(initial, pins, writer, head, slot), mismatch);
assert.throws(() => guardRelease(initial, pins, writer, head), mismatch);
const carriedEmpty = advanceCustody(advanceCustody(initial, { kind: "fence" }), {
  kind: "promote",
  writer: successor,
  head,
  pending: null,
});
checkCustody(carriedEmpty, pins, successor, head, null);
assert.throws(() => guardRelease(carriedEmpty, pins, successor, head), mismatch);
assert.throws(() => guardRelease(reserved, pins, writer, head), mismatch);
assert.throws(() => guardRelease(reserved, pins, writer, next), mismatch);
assert.throws(() => guardSigning(reserved, pins, successor, head, slot), mismatch);
for (const rival of rivals)
  assert.throws(() => guardSigning(reserved, pins, writer, head, rival), mismatch);

// Restart can retry the same signing request. No second reservation is
// needed. A result cannot release the position until its successor is saved.
const retry = copyCustody(reserved);
guardSigning(retry, pins, writer, head, slot);
guardSigning(retry, pins, writer, head, slot);
assert.throws(() => advanceCustody(retry, { kind: "reserve", reservation: slot }), mismatch);
const ack = { kind: "acknowledge", reservation: slot, head: next } as const;
assert.throws(() => advanceCustody(initial, ack), mismatch);
for (const wrong of [head, { ...next, size: next.size + 1 }, { ...next, root: head.root }])
  assert.throws(() => advanceCustody(retry, { ...ack, head: wrong }), mismatch);
const saved = advanceCustody(retry, ack);
assert.equal(saved.serial, 2);
assert.equal(saved.pending, null);
assert.deepEqual(saved.head, next);
guardRelease(saved, pins, writer, next);
guardRelease(copyCustody(saved), pins, writer, next);
assert.throws(() => guardRelease(saved, pins, successor, next), mismatch);
assert.throws(() => guardRelease(saved, pins, writer, head), mismatch);
assert.throws(() => guardRelease(saved, pins, writer, { ...next, root: head.root }), mismatch);
assert.throws(() => advanceCustody(saved, ack), mismatch);
assert.throws(() => guardSigning(saved, pins, writer, head, slot), mismatch);

// A ballot has no separate credential. Its acknowledgement must advance
// the new position, and the previous result cannot clear it.
const ballot = { position: next.size, payload: slot.payload, credential: Buffer.alloc(0) };
const second = advanceCustody(saved, { kind: "reserve", reservation: ballot });
guardSigning(second, pins, writer, next, ballot);
assert.throws(() => advanceCustody(second, ack), mismatch);
assert.throws(() => guardRelease(second, pins, writer, next), mismatch);
assert.throws(() => copyCustody({ ...second, pending: null }), invalid);
assert.throws(() => copyCustody({ ...second, pending: slot }), invalid);
const final = { size: 14, root: "05".repeat(32) };
const last = advanceCustody(second, { kind: "acknowledge", reservation: ballot, head: final });
guardRelease(last, pins, writer, final);

// The fence blocks the old writer even before promotion. The successor
// inherits the exact outstanding obligation, including the credential.
const promote = { kind: "promote", writer: successor, head, pending: slot } as const;
assert.throws(() => advanceCustody(reserved, promote), mismatch);
const fenced = advanceCustody(reserved, { kind: "fence" });
assert.equal(fenced.fenced, true);
assert.throws(() => guardSigning(fenced, pins, writer, head, slot), mismatch);
assert.throws(() => advanceCustody(fenced, ack), mismatch);
assert.throws(() => advanceCustody(fenced, { kind: "fence" }), mismatch);
for (const wrong of [
  { ...promote, writer },
  { ...promote, head: { ...head, root: next.root } },
  { ...promote, pending: null },
])
  assert.throws(() => advanceCustody(fenced, wrong), mismatch);

for (const pending of rivals)
  assert.throws(() => advanceCustody(fenced, { ...promote, pending }), mismatch);
const moved = advanceCustody(fenced, promote);
assert.equal(moved.serial, 3);
assert.equal(moved.fenced, false);
assert.deepEqual(moved.retired, [writer]);
assert.deepEqual(moved.pending, slot);
assert.throws(() => guardSigning(moved, pins, writer, head, slot), mismatch);
guardSigning(moved, pins, successor, head, slot);
const completed = advanceCustody(moved, ack);
guardRelease(completed, pins, successor, next);
const stopped = advanceCustody(completed, { kind: "fence" });
assert.throws(() => guardRelease(stopped, pins, successor, next), mismatch);
const empty = { kind: "promote", writer, head: next, pending: null } as const;
assert.throws(() => advanceCustody(stopped, empty), mismatch);
const fresh = advanceCustody(stopped, { ...empty, writer: "sv_third" });
assert.deepEqual(fresh.retired, [writer, successor]);
guardRelease(fresh, pins, "sv_third", next);
console.log(
  "Reservation custody preserves the exact pending request through retry and fenced handoff.",
);
