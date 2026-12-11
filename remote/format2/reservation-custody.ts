// Experimental independent authority for a single election. The controller
// authenticates writers, serializes changes against the entire prior state,
// and supplies Lean-verified opening and extension heads under these pins.
// A root alone cannot establish that a particular request was included.
import type { SignerAnchor } from "./count-signer-checkpoint.ts";
import type { Head, Pins } from "./recording.ts";

export interface Reservation {
  position: number;
  payload: Buffer;
  credential: Buffer;
}

/** The exact verified witness reply and the two histories it connects. */
export interface WitnessWinner {
  beforeDigest: string;
  note: Buffer;
  head: Head;
  historyDigest: string;
}

export type FreezePhase = "open" | "intent" | "frozen";

export interface CustodyState {
  pins: Pins;
  writer: string;
  retired: string[];
  serial: number;
  fenced: boolean;
  freeze: FreezePhase;
  head: Head;
  pending: Reservation | null;
  signer: SignerAnchor | null;
  winner: WitnessWinner | null;
}

export type CustodyAction =
  | { kind: "reserve"; reservation: Reservation }
  | { kind: "checkpoint"; reservation: Reservation; next: SignerAnchor }
  | { kind: "retain"; reservation: Reservation; winner: WitnessWinner }
  | { kind: "acknowledge"; reservation: Reservation; head: Head }
  | { kind: "begin-freeze"; head: Head }
  | { kind: "acknowledge-freeze"; head: Head }
  | { kind: "fence" }
  | { kind: "promote"; writer: string; head: Head; pending: Reservation | null };

function valid(ok: boolean): void {
  if (!ok) throw Error("invalid-custody");
}

function requireMatch(ok: boolean): void {
  if (!ok) throw Error("custody-mismatch");
}

function digest(value: string): boolean {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function writerName(value: string): boolean {
  return typeof value === "string" && /^[a-z_][a-z0-9_]{0,62}$/.test(value);
}

function copyHead(value: Head): Head {
  valid(!!value);
  const { size, root } = value;
  valid(Number.isSafeInteger(size) && size >= 1 && size <= 256 && digest(root));
  return { size, root };
}

function copyReservation(value: Reservation): Reservation {
  valid(!!value);
  const { position, payload, credential } = value;
  // An empty credential denotes a ballot. A replacement has two separately
  // bounded fields. Keep their boundary even when the concatenation agrees.
  valid(
    Number.isSafeInteger(position) &&
      position >= 1 &&
      position < 256 &&
      Buffer.isBuffer(payload) &&
      Buffer.isBuffer(credential) &&
      credential.length <= 1048576 &&
      payload.length > 0 &&
      payload.length <= (credential.length ? 1048576 : 16 * 1048576),
  );
  return { position, payload: Buffer.from(payload), credential: Buffer.from(credential) };
}

function samePending(a: Reservation | null, b: Reservation | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.position === b.position && a.payload.equals(b.payload) && a.credential.equals(b.credential)
  );
}

function sameHead(a: Head, b: Head): boolean {
  return a.size === b.size && a.root === b.root;
}

// Provision, fix the timestamp, then grant and retain each of two signatures.
const signedRevision = 5;

function copySigner(value: SignerAnchor): SignerAnchor {
  valid(!!value);
  const { identity, revision, digest: hash } = value;
  valid(digest(identity) && digest(hash));
  valid(Number.isSafeInteger(revision) && revision >= 0 && revision <= signedRevision);
  return { identity, revision, digest: hash };
}

function copyWinner(value: WitnessWinner): WitnessWinner {
  valid(!!value);
  const { beforeDigest, note, head, historyDigest } = value;
  valid(digest(beforeDigest) && digest(historyDigest));
  valid(Buffer.isBuffer(note) && note.length > 0 && note.length <= 1048576);
  return { beforeDigest, note: Buffer.from(note), head: copyHead(head), historyDigest };
}

export function sameWinner(a: WitnessWinner, b: WitnessWinner): boolean {
  return (
    a.beforeDigest === b.beforeDigest &&
    a.historyDigest === b.historyDigest &&
    sameHead(a.head, b.head) &&
    a.note.equals(b.note)
  );
}

// Subtract the changes spent on handoffs, pending work and freeze.
// Every remaining pair of changes must be one acknowledged append.
export function completed(state: CustodyState): number {
  return (
    (state.serial -
      2 * state.retired.length -
      Number(state.freeze !== "open") -
      Number(state.freeze === "frozen") -
      Number(state.fenced) -
      Number(state.pending !== null)) /
    2
  );
}

export function copyCustody(state: CustodyState): CustodyState {
  valid(!!state);
  const { pins, writer, serial, fenced, freeze, pending, signer, winner } = state;
  valid(freeze === "open" || freeze === "intent" || freeze === "frozen");
  valid(freeze === "open" || pending === null);
  valid(!!pins && digest(pins.definition) && digest(pins.election));
  valid(writerName(writer) && Number.isSafeInteger(serial) && typeof fenced === "boolean");
  valid(Array.isArray(state.retired) && state.retired.length <= 256);
  const retired = [...state.retired];
  valid(retired.every(writerName) && new Set([...retired, writer]).size === retired.length + 1);
  const head = copyHead(state.head);
  const copy = {
    pins: { definition: pins.definition, election: pins.election },
    writer,
    retired,
    serial,
    fenced,
    freeze,
    head,
    pending: pending === null ? null : copyReservation(pending),
    signer: signer === null ? null : copySigner(signer),
    winner: winner === null ? null : copyWinner(winner),
  };
  const count = completed(copy);
  valid(Number.isInteger(count) && count >= 0 && count < head.size);
  valid(copy.pending === null || copy.pending.position === head.size);
  if (copy.signer) {
    valid(copy.pending !== null && (!copy.winner || copy.signer.revision === signedRevision));
  }
  if (copy.winner) {
    const after = copy.winner.head;
    valid(
      copy.pending
        ? after.size === head.size + 1 && after.root !== head.root
        : count > 0 && sameHead(after, head),
    );
  }
  return copy;
}

/** Exclusive provisioning at a verified opening only. Never bootstrap from a backup. */
export function initialCustody(pins: Pins, writer: string, head: Head): CustodyState {
  return copyCustody({
    pins,
    writer,
    head,
    retired: [],
    serial: 0,
    fenced: false,
    freeze: "open",
    pending: null,
    signer: null,
    winner: null,
  });
}

export function sameCustody(a: CustodyState, b: CustodyState): boolean {
  const x = copyCustody(a);
  const y = copyCustody(b);
  return (
    x.serial === y.serial &&
    x.writer === y.writer &&
    x.fenced === y.fenced &&
    x.freeze === y.freeze &&
    x.pins.definition === y.pins.definition &&
    x.pins.election === y.pins.election &&
    x.retired.length === y.retired.length &&
    x.retired.every((writer, i) => writer === y.retired[i]) &&
    sameHead(x.head, y.head) &&
    samePending(x.pending, y.pending) &&
    x.signer?.identity === y.signer?.identity &&
    x.signer?.revision === y.signer?.revision &&
    x.signer?.digest === y.signer?.digest &&
    (x.winner === null || y.winner === null
      ? x.winner === y.winner
      : sameWinner(x.winner, y.winner))
  );
}

/** The primary still holds the predecessor while the intent is pending.
 * After acknowledgment, the retained reply names the current history. */
export function checkWinnerHistory(state: CustodyState, historyDigest: string): void {
  const current = copyCustody(state);
  const { pending, winner } = current;
  if (!winner) {
    // Only the opening or a newly reserved position has no saved reply.
    requireMatch(pending !== null || completed(current) === 0);
    return;
  }
  valid(digest(historyDigest));
  requireMatch(historyDigest === (pending ? winner.beforeDigest : winner.historyDigest));
}

function checkCopy(state: CustodyState, head: Head, pending: Reservation | null): void {
  requireMatch(
    sameHead(state.head, copyHead(head)) &&
      samePending(state.pending, pending === null ? null : copyReservation(pending)),
  );
}

function active(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  pending: Reservation | null,
): CustodyState {
  const current = copyCustody(state);
  valid(!!pins && digest(pins.definition) && digest(pins.election) && writerName(writer));
  requireMatch(
    !current.fenced &&
      current.writer === writer &&
      current.pins.definition === pins.definition &&
      current.pins.election === pins.election,
  );
  checkCopy(current, head, pending);
  return current;
}

/** Ordinary operations require matching settled copies. Only an explicit
 * freeze retry may cross the gap between intent and acknowledgement. */
export function checkCustody(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  pending: Reservation | null,
  frozen = false,
): void {
  valid(typeof frozen === "boolean");
  const current = active(state, pins, writer, head, pending);
  requireMatch(current.freeze === (frozen ? "frozen" : "open"));
}

/** The caller must check the primary has no pending slot and authenticate
 * the exact head and cutoff separately before changing either freeze copy. */
export function guardFreeze(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  phase: FreezePhase,
): void {
  valid(phase === "open" || phase === "intent" || phase === "frozen");
  requireMatch(active(state, pins, writer, head, null).freeze === phase);
}

/** At the same verified head, retries may finish a primary freeze, retain
 * its marker or acknowledge it. A retained marker forbids refreezing an
 * open primary. Acknowledged freezes require both markers on every retry. */
export function checkFreezeRetry(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  primaryFrozen: boolean,
  retainedFrozen: boolean,
): void {
  valid(typeof primaryFrozen === "boolean" && typeof retainedFrozen === "boolean");
  const { freeze } = active(state, pins, writer, head, null);
  requireMatch(!retainedFrozen || primaryFrozen);
  if (freeze === "open") requireMatch(!primaryFrozen);
  if (freeze === "frozen") requireMatch(retainedFrozen);
}

/** A delayed candidate may arrive after another reply has already won. */
export function guardCandidate(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  reservation: Reservation,
): CustodyState {
  valid(!!reservation);
  const current = active(state, pins, writer, head, reservation);
  requireMatch(current.freeze === "open");
  return current;
}

/** Require a fresh check before calling a key, even at the same serial. */
export function guardSigning(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  reservation: Reservation,
): void {
  requireMatch(guardCandidate(state, pins, writer, head, reservation).winner === null);
}

/** Use the durable acknowledgement result and verified append head. A lost
 * acknowledgement stops release. Never pass a locally computed successor. */
export function guardRelease(state: CustodyState, pins: Pins, writer: string, head: Head): void {
  checkCustody(state, pins, writer, head, null);
  requireMatch(completed(state) > 0);
}

/** Compute a candidate for an atomic compare-and-swap. Retain intent before
 * primary reservation. Acknowledge only after verifying the exact request's
 * committed one-step extension. Only an explicit authority decision after
 * fencing may install a fresh writer carrying the same head and pending bytes. */
export function advanceCustody(state: CustodyState, action: CustodyAction): CustodyState {
  const next = copyCustody(state);
  valid(!!action);
  switch (action.kind) {
    case "reserve": {
      const reservation = copyReservation(action.reservation);
      requireMatch(
        next.freeze === "open" &&
          !next.fenced &&
          !next.pending &&
          reservation.position === next.head.size,
      );
      next.pending = reservation;
      next.winner = null;
      break;
    }
    case "checkpoint": {
      const reservation = copyReservation(action.reservation);
      const signer = copySigner(action.next);
      requireMatch(
        next.freeze === "open" &&
          !next.fenced &&
          !next.winner &&
          samePending(next.pending, reservation) &&
          (next.signer
            ? signer.identity === next.signer.identity &&
              signer.revision === next.signer.revision + 1
            : signer.revision === 0),
      );
      // Like the winner, this advances only inside the exact pending slot.
      next.signer = signer;
      return next;
    }
    case "retain": {
      const reservation = copyReservation(action.reservation);
      const winner = copyWinner(action.winner);
      requireMatch(
        next.freeze === "open" &&
          !next.fenced &&
          samePending(next.pending, reservation) &&
          (!next.signer || next.signer.revision === signedRevision) &&
          winner.head.size === next.head.size + 1 &&
          winner.head.root !== next.head.root &&
          (!next.winner || sameWinner(next.winner, winner)),
      );
      // This is still the same reservation. CAS compares the full state,
      // including the winner, rather than relying on a serial increment.
      next.winner = winner;
      return next;
    }
    case "acknowledge": {
      // Abstract journal traces may omit the witness step. The guarded
      // recorder separately requires a retained winner before acknowledgment.
      const head = copyHead(action.head);
      const reservation = copyReservation(action.reservation);
      requireMatch(
        next.freeze === "open" &&
          !next.fenced &&
          samePending(next.pending, reservation) &&
          (!next.signer || next.winner !== null) &&
          head.size === next.head.size + 1 &&
          head.root !== next.head.root &&
          (!next.winner || sameHead(next.winner.head, head)),
      );
      next.head = head;
      next.pending = null;
      next.signer = null;
      break;
    }
    case "begin-freeze":
    case "acknowledge-freeze": {
      const begin = action.kind === "begin-freeze";
      requireMatch(!next.fenced && next.freeze === (begin ? "open" : "intent"));
      checkCopy(next, action.head, null);
      next.freeze = begin ? "intent" : "frozen";
      break;
    }
    case "fence":
      requireMatch(!next.fenced);
      next.fenced = true;
      break;
    case "promote": {
      const { writer } = action;
      valid(writerName(writer));
      requireMatch(
        next.freeze === "open" &&
          next.fenced &&
          !next.signer &&
          !(next.pending && next.winner) &&
          next.writer !== writer &&
          next.retired.length < 256 &&
          !next.retired.includes(writer),
      );
      checkCopy(next, action.head, action.pending);
      next.retired.push(next.writer);
      next.writer = writer;
      next.fenced = false;
      break;
    }
    default:
      throw Error("invalid-custody");
  }
  next.serial++;
  return next;
}
