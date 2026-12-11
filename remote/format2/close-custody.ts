// Experimental custody of the freeze sentinel and first voting signature.
// The controller authenticates the frozen history and exact stage requests
// in Lean. It supplies only verified responses, including on every retry.
// Persist each transition atomically against the entire prior state.
import type { Head, Pins } from "./recording.ts";
import { guardFreeze, initialCustody, type CustodyState } from "./reservation-custody.ts";

export type CloseStage = "freeze" | "voting";
export interface CloseSlot {
  request: Buffer;
  response: Buffer | null;
  acknowledged: boolean;
}
export interface CloseState {
  pins: Pins;
  writer: string;
  head: Head;
  serial: number;
  freeze: CloseSlot | null;
  voting: CloseSlot | null;
}
export interface ClosePair {
  request: Buffer;
  response: Buffer;
}
export interface ClosePrimary {
  freeze: ClosePair | null;
  voting: ClosePair | null;
}
export type CloseAction =
  | { kind: "begin"; stage: CloseStage; request: Buffer }
  | ({ kind: "retain" | "acknowledge"; stage: CloseStage } & ClosePair);

// Stage requests include the framed finalization context. A voting reply
// contains a length word each for the entry and its signed body.
export const freezeRequestLimit: number = 16 * 1024 * 1024 + 1024;
export const votingRequestLimit: number = 1024 * 1024 + 1024;
export const votingResponseLimit: number = 65535 + 1024 * 1024 + 8;

function valid(ok: boolean): asserts ok {
  if (!ok) throw Error("invalid-custody");
}
function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}
function request(stage: CloseStage, bytes: Buffer): Buffer {
  const limit = stage === "freeze" ? freezeRequestLimit : votingRequestLimit;
  valid(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit);
  return Buffer.from(bytes);
}
function response(stage: CloseStage, bytes: Buffer): Buffer {
  valid(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= votingResponseLimit);
  if (stage === "freeze") valid(bytes.length === 1 && bytes[0] === 1);
  return Buffer.from(bytes);
}
function slot(stage: CloseStage, value: CloseSlot | null): CloseSlot | null {
  if (value === null) return null;
  valid(!!value && typeof value.acknowledged === "boolean");
  valid(!value.acknowledged || value.response !== null);
  return {
    request: request(stage, value.request),
    response: value.response === null ? null : response(stage, value.response),
    acknowledged: value.acknowledged,
  };
}
function phase(value: CloseSlot | null) {
  if (!value) return 0;
  return value.acknowledged ? 3 : value.response ? 2 : 1;
}

export function copyClose(state: CloseState): CloseState {
  valid(!!state);
  const { pins, writer, head } = initialCustody(state.pins, state.writer, state.head);
  const freeze = slot("freeze", state.freeze);
  const voting = slot("voting", state.voting);
  valid(!voting || freeze?.acknowledged === true);
  const serial = phase(freeze) + phase(voting);
  valid(state.serial === serial);
  return { pins, writer, head, serial, freeze, voting };
}

export function initialClose(custody: CustodyState): CloseState {
  valid(!!custody);
  const { pins, writer, head } = custody;
  guardFreeze(custody, pins, writer, head, "frozen");
  return copyClose({ pins, writer, head, serial: 0, freeze: null, voting: null });
}

function sameSlot(a: CloseSlot | null, b: CloseSlot | null) {
  if (!a || !b) return a === b;
  return (
    a.acknowledged === b.acknowledged &&
    a.request.equals(b.request) &&
    (a.response && b.response ? a.response.equals(b.response) : a.response === b.response)
  );
}

export function sameClose(a: CloseState, b: CloseState): boolean {
  const x = copyClose(a);
  const y = copyClose(b);
  return (
    x.pins.definition === y.pins.definition &&
    x.pins.election === y.pins.election &&
    x.writer === y.writer &&
    x.head.size === y.head.size &&
    x.head.root === y.head.root &&
    x.serial === y.serial &&
    sameSlot(x.freeze, y.freeze) &&
    sameSlot(x.voting, y.voting)
  );
}

function active(state: CloseState, custody: CustodyState) {
  const current = copyClose(state);
  guardFreeze(custody, current.pins, current.writer, current.head, "frozen");
  return current;
}

/** Check both primary slots under the writer lock. Only a retained,
 * unacknowledged winner may still be absent from the primary. */
export function checkClosePrimary(
  state: CloseState,
  custody: CustodyState,
  primary: ClosePrimary,
): void {
  const current = active(state, custody);
  valid(
    !!primary &&
      Object.keys(primary).length === 2 &&
      Object.hasOwn(primary, "freeze") &&
      Object.hasOwn(primary, "voting"),
  );
  for (const stage of ["freeze", "voting"] as const) {
    const saved = current[stage];
    const row = primary[stage];
    if (row === null) {
      match(!saved?.acknowledged);
    } else {
      valid(!!row);
      match(
        !!saved?.response &&
          saved.request.equals(request(stage, row.request)) &&
          saved.response.equals(response(stage, row.response)),
      );
    }
  }
}

function votingIntent(state: CloseState, custody: CustodyState, bytes: Buffer): CloseSlot {
  const { voting } = active(state, custody);
  match(!!voting && voting.request.equals(request("voting", bytes)));
  return voting;
}

/** Recheck immediately before asking for a new voting signature. */
export function guardCloseSigning(state: CloseState, custody: CustodyState, bytes: Buffer): void {
  match(votingIntent(state, custody, bytes).response === null);
}

/** An in-flight signer can finish after another reply has already won. */
export function guardCloseCandidate(state: CloseState, custody: CustodyState, bytes: Buffer): void {
  votingIntent(state, custody, bytes);
}

/** Begin before signing. Retain a verified response before primary insertion.
 * Use only the durable winner, including when a randomized candidate loses.
 * Acknowledge with the exact pair reread after the primary commit. */
export function advanceClose(
  state: CloseState,
  custody: CustodyState,
  action: CloseAction,
): CloseState {
  const next = active(state, custody);
  valid(!!action);
  const { kind, stage } = action;
  valid(stage === "freeze" || stage === "voting");
  valid(kind === "begin" || kind === "retain" || kind === "acknowledge");
  const bytes = request(stage, action.request);
  match(stage === "freeze" || next.freeze?.acknowledged === true);
  const saved = next[stage];
  if (saved) match(saved.request.equals(bytes));
  if (kind === "begin") {
    if (saved) return next;
    next[stage] = { request: bytes, response: null, acknowledged: false };
  } else {
    match(!!saved);
    const reply = response(stage, action.response);
    if (kind === "retain") {
      if (saved.response) return next;
      saved.response = reply;
    } else {
      match(!!saved.response && saved.response.equals(reply));
      if (saved.acknowledged) return next;
      saved.acknowledged = true;
    }
  }
  next.serial++;
  return next;
}
