// Experimental independent authority for a single election. The controller
// authenticates writers, serializes changes against the entire prior state,
// and supplies Lean-verified opening and extension heads under these pins.
// A root alone cannot establish that a particular request was included.
import type { Head, Pins } from "./recording.ts";

export interface Reservation {
  position: number;
  payload: Buffer;
  credential: Buffer;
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
}

export type CustodyAction =
  | { kind: "reserve"; reservation: Reservation }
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
  const { pins, writer, serial, fenced, freeze, pending } = state;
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
  };
  const count = completed(copy);
  valid(Number.isInteger(count) && count >= 0 && count < head.size);
  valid(copy.pending === null || copy.pending.position === head.size);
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
    samePending(x.pending, y.pending)
  );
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

/** Require a fresh check at signing. A snapshot is not a transferable lease. */
export function guardSigning(
  state: CustodyState,
  pins: Pins,
  writer: string,
  head: Head,
  reservation: Reservation,
): void {
  valid(!!reservation);
  checkCustody(state, pins, writer, head, reservation);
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
      break;
    }
    case "acknowledge": {
      const head = copyHead(action.head);
      const reservation = copyReservation(action.reservation);
      requireMatch(
        next.freeze === "open" &&
          !next.fenced &&
          samePending(next.pending, reservation) &&
          head.size === next.head.size + 1 &&
          head.root !== next.head.root,
      );
      next.head = head;
      next.pending = null;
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
