// Exercise the custody policy on detached observations. The storage tests
// cover interrupted writes and stale snapshots at the compare-and-swap boundary.
import assert from "node:assert/strict";
import {
  advanceCustody,
  checkCustody,
  checkWinnerHistory,
  copyCustody,
  guardCandidate,
  guardRelease,
  guardSigning,
  initialCustody,
  sameCustody,
  sameWinner,
  type CustodyState,
  type Reservation,
  type WitnessWinner,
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
assert.equal(initial.winner, null);
assert.equal(initial.signer, null);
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
for (const missing of [
  undefined,
  null,
  {},
  { ...initial, pending: undefined },
  { ...reserved, signer: undefined },
  { ...initial, winner: undefined },
]) {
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

// A verified note belongs to this exact pending request. Two different
// witness replies can name the same root. Only the first may be committed.
const winner: WitnessWinner = {
  beforeDigest: "ab".repeat(32),
  note: Buffer.of(4, 2),
  head: { ...next },
  historyDigest: "cd".repeat(32),
};
// The abstract trace can acknowledge without a note. A real history check
// must reject that gap, except when a fresh reservation cleared the old note.
checkWinnerHistory(initial, winner.beforeDigest);
checkWinnerHistory(reserved, winner.beforeDigest);
assert.throws(() => checkWinnerHistory(saved, winner.historyDigest), mismatch);
checkWinnerHistory(second, winner.historyDigest);
const retain = { kind: "retain", reservation: slot, winner } as const;
for (const state of [initial, saved, fenced])
  assert.throws(() => advanceCustody(state, retain), mismatch);
for (const rival of rivals)
  assert.throws(() => advanceCustody(reserved, { ...retain, reservation: rival }), mismatch);
for (const wrong of [head, { ...next, size: next.size + 1 }, { ...next, root: head.root }]) {
  const bad = { ...winner, head: wrong };
  assert.throws(() => advanceCustody(reserved, { ...retain, winner: bad }), mismatch);
  assert.throws(() => copyCustody({ ...reserved, winner: bad }), invalid);
}
for (const bad of [
  { ...winner, note: Buffer.alloc(0) },
  { ...winner, note: Buffer.alloc(1048577) },
  { ...winner, beforeDigest: winner.beforeDigest.toUpperCase() },
  { ...winner, historyDigest: winner.historyDigest.slice(1) },
  { ...winner, head: { ...next, root: "-" } },
]) {
  assert.throws(() => advanceCustody(reserved, { ...retain, winner: bad }), invalid);
  assert.throws(() => copyCustody({ ...reserved, winner: bad }), invalid);
}
advanceCustody(reserved, { ...retain, winner: { ...winner, note: Buffer.alloc(1048576) } });
assert.throws(() => copyCustody({ ...initial, winner: { ...winner, head } }), invalid);

const supplied = { ...winner, head: { ...next }, note: Buffer.from(winner.note) };
const retained = advanceCustody(reserved, { ...retain, winner: supplied });
supplied.note.fill(0);
supplied.head.root = head.root;
assert.deepEqual(retained.winner, winner);
assert.equal(retained.serial, reserved.serial);
assert.equal(reserved.winner, null);
assert(!sameCustody(reserved, retained));
assert(sameCustody(retained, advanceCustody(retained, retain)));
const detached = copyCustody(retained);
assert(detached.winner);
detached.winner.note.fill(0);
assert(!sameCustody(detached, retained));
assert.deepEqual(retained.winner, winner);
guardCandidate(retained, pins, writer, head, slot);
assert.throws(() => guardSigning(retained, pins, writer, head, slot), mismatch);
assert.throws(() => guardRelease(retained, pins, writer, next), mismatch);
checkWinnerHistory(retained, winner.beforeDigest);
assert.throws(() => checkWinnerHistory(retained, winner.historyDigest), mismatch);
for (const rival of [
  { ...winner, note: Buffer.of(4, 3) },
  { ...winner, head: { ...next, root: final.root } },
  { ...winner, beforeDigest: head.root },
  { ...winner, historyDigest: next.root },
]) {
  assert(!sameWinner(winner, rival));
  assert(!sameCustody(retained, { ...retained, winner: rival }));
  assert.throws(() => advanceCustody(retained, { ...retain, winner: rival }), mismatch);
}
const paused = advanceCustody(retained, { kind: "fence" });
assert.deepEqual(paused.winner, winner);
assert.throws(() => advanceCustody(paused, promote), mismatch);
assert.throws(() => advanceCustody(paused, ack), mismatch);
assert.throws(() => guardCandidate(paused, pins, writer, head, slot), mismatch);

const otherHead = { ...next, root: final.root };
assert.throws(() => advanceCustody(retained, { ...ack, head: otherHead }), mismatch);
const acknowledged = advanceCustody(retained, ack);
assert.deepEqual(acknowledged, { ...saved, winner });
assert.throws(() => copyCustody({ ...acknowledged, head: otherHead }), invalid);
checkWinnerHistory(acknowledged, winner.historyDigest);
assert.throws(() => checkWinnerHistory(acknowledged, winner.beforeDigest), mismatch);
const transferred = advanceCustody(advanceCustody(acknowledged, { kind: "fence" }), {
  ...empty,
  writer: successor,
});
assert.deepEqual(transferred.winner, winner);
const intent = advanceCustody(transferred, { kind: "begin-freeze", head: next });
assert.deepEqual(intent.winner, winner);
const frozen = advanceCustody(intent, { kind: "acknowledge-freeze", head: next });
assert.deepEqual(frozen.winner, winner);
checkWinnerHistory(frozen, winner.historyDigest);
assert.throws(
  () => checkWinnerHistory({ ...frozen, winner: null }, winner.historyDigest),
  mismatch,
);
assert.deepEqual(advanceCustody(acknowledged, { kind: "reserve", reservation: ballot }), second);

// The signer belongs to a single pending request. Each transition changes
// the full CAS snapshot, even though every revision shares the same serial.
function checkpoint(revision: number) {
  return {
    kind: "checkpoint",
    reservation: slot,
    next: {
      identity: "de".repeat(32),
      revision,
      digest: "ab".repeat(31) + revision.toString(16).padStart(2, "0"),
    },
  } as const;
}
const start = checkpoint(0);
for (const state of [initial, fenced, retained, acknowledged, frozen])
  assert.throws(() => advanceCustody(state, start), mismatch);
for (const reservation of [...rivals, { ...slot, position: slot.position + 1 }])
  assert.throws(() => advanceCustody(reserved, { ...start, reservation }), mismatch);
assert.throws(() => advanceCustody(reserved, checkpoint(1)), mismatch);
for (const bad of [
  { ...start.next, identity: start.next.identity.toUpperCase() },
  { ...start.next, digest: start.next.digest.slice(1) },
  ...[-1, 0.5, 6, NaN].map((revision) => ({
    identity: start.next.identity,
    digest: start.next.digest,
    revision,
  })),
]) {
  assert.throws(() => copyCustody({ ...reserved, signer: bad }), invalid);
  assert.throws(() => advanceCustody(reserved, { ...start, next: bad }), invalid);
}
assert.throws(() => copyCustody({ ...initial, signer: start.next }), invalid);
const anchored = advanceCustody(reserved, start);
assert.notEqual(anchored.signer, start.next);
assert.notEqual(copyCustody(anchored).signer, anchored.signer);
assert(sameCustody(anchored, copyCustody(anchored)));
assert(!sameCustody(anchored, reserved));
for (const signer of [
  { ...start.next, identity: head.root },
  { ...start.next, digest: head.root },
  { ...start.next, revision: 1 },
])
  assert(!sameCustody(anchored, { ...anchored, signer }));
const changed = { ...checkpoint(1).next, identity: head.root };
assert.throws(() => advanceCustody(anchored, { ...start, next: changed }), mismatch);
assert.throws(() => advanceCustody(anchored, checkpoint(2)), mismatch);
let current = anchored;
for (let i = 0; i <= 5; i++) {
  assert.deepEqual(current.signer, checkpoint(i).next);
  assert.equal(current.serial, reserved.serial);
  guardSigning(copyCustody(current), pins, writer, head, slot);
  assert.throws(() => advanceCustody(current, checkpoint(i)), mismatch);
  if (i > 0) assert.throws(() => advanceCustody(current, checkpoint(i - 1)), mismatch);
  assert.throws(() => advanceCustody(current, ack), mismatch);
  const stoppedSigner = advanceCustody(current, { kind: "fence" });
  assert.deepEqual(stoppedSigner.signer, current.signer);
  assert.throws(() => guardSigning(stoppedSigner, pins, writer, head, slot), mismatch);
  assert.throws(() => advanceCustody(stoppedSigner, promote), mismatch);
  if (i === 5) break;
  assert.throws(() => advanceCustody(stoppedSigner, checkpoint(i + 1)), mismatch);
  assert.throws(() => advanceCustody(current, retain), mismatch);
  assert.throws(() => copyCustody({ ...current, winner }), invalid);
  current = advanceCustody(current, checkpoint(i + 1));
}
const signed = advanceCustody(current, retain);
assert.deepEqual(signed.signer, current.signer);
assert.throws(() => guardSigning(signed, pins, writer, head, slot), mismatch);
assert.throws(() => advanceCustody(signed, { ...ack, head: otherHead }), mismatch);
assert.deepEqual(advanceCustody(signed, ack), acknowledged);
console.log("Reservation custody checked signer progress, witness retention and fenced handoff.");
