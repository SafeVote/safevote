// Experimental custody from the freeze sentinel through the count witness.
// The controller authenticates the frozen history and exact stage requests
// in Lean. It supplies only verified responses, including on every retry.
// Persist each transition atomically against the entire prior state.
import type { Head, Pins } from "./recording.ts";
import { guardFreeze, initialCustody, type CustodyState } from "./reservation-custody.ts";

const stages = [
  "freeze",
  "voting",
  "canvass",
  "close-witness",
  "guardians",
  "counts",
  "count-witness",
] as const;
export const closeStages: typeof stages = Object.freeze(stages);
export type CloseStage = (typeof closeStages)[number];
export interface CloseSlot {
  request: Buffer;
  response: Buffer | null;
  acknowledged: boolean;
}
export interface CloseState extends Record<CloseStage, CloseSlot | null> {
  pins: Pins;
  writer: string;
  head: Head;
  serial: number;
}
export interface ClosePair {
  request: Buffer;
  response: Buffer;
}
export type ClosePrimary = Record<CloseStage, ClosePair | null>;

function emptySlots(): Record<CloseStage, null> {
  return {
    freeze: null,
    voting: null,
    canvass: null,
    "close-witness": null,
    guardians: null,
    counts: null,
    "count-witness": null,
  };
}

export function emptyClosePrimary(): ClosePrimary {
  return emptySlots();
}
export type CloseAction =
  | { kind: "begin"; stage: CloseStage; request: Buffer }
  | ({ kind: "retain" | "acknowledge"; stage: CloseStage } & ClosePair);

// Stage requests include the framed finalization context. A voting reply
// contains a length word each for the entry and its signed body. All
// signed count rows share one packet budget and one durable winner.
const packetLimit = 16 * 1024 * 1024;
export const freezeRequestLimit: number = packetLimit + 1024;
export const votingRequestLimit: number = 1024 * 1024 + 1024;
export const votingResponseLimit: number = 65535 + 1024 * 1024 + 8;

function valid(ok: boolean): asserts ok {
  if (!ok) throw Error("invalid-custody");
}
function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}
export function requestLimit(stage: CloseStage): number {
  valid(closeStages.includes(stage));
  if (stage === "freeze" || stage === "guardians" || stage === "counts") return packetLimit + 1024;
  return stage === "close-witness" || stage === "count-witness" ? 318 + 1024 : votingRequestLimit;
}
export function responseLimit(stage: CloseStage): number {
  valid(closeStages.includes(stage));
  if (stage === "freeze") return 1;
  if (stage === "guardians" || stage === "counts") return packetLimit;
  return stage === "close-witness" || stage === "count-witness" ? 1024 * 1024 : votingResponseLimit;
}
function request(stage: CloseStage, bytes: Buffer): Buffer {
  const limit = requestLimit(stage);
  valid(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit);
  return Buffer.from(bytes);
}
function response(stage: CloseStage, bytes: Buffer): Buffer {
  valid(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= responseLimit(stage));
  if (stage === "freeze") valid(bytes[0] === 1);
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
  const copy: CloseState = { pins, writer, head, serial: 0, ...emptySlots() };
  for (const [index, stage] of closeStages.entries()) {
    const saved = slot(stage, state[stage]);
    // Each predecessor needs all three transitions before a successor begins.
    valid(!saved || copy.serial === 3 * index);
    copy[stage] = saved;
    copy.serial += phase(saved);
  }
  valid(state.serial === copy.serial);
  return copy;
}

export function initialClose(custody: CustodyState): CloseState {
  valid(!!custody);
  const { pins, writer, head } = custody;
  guardFreeze(custody, pins, writer, head, "frozen");
  return copyClose({ pins, writer, head, serial: 0, ...emptySlots() });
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
    closeStages.every((stage) => sameSlot(x[stage], y[stage]))
  );
}

function active(state: CloseState, custody: CustodyState) {
  const current = copyClose(state);
  guardFreeze(custody, current.pins, current.writer, current.head, "frozen");
  return current;
}

function primaryShape(primary: ClosePrimary) {
  valid(
    !!primary &&
      Object.keys(primary).length === closeStages.length &&
      closeStages.every((stage) => Object.hasOwn(primary, stage)),
  );
}

/** A primary can only hold a prefix of the ordered close stages. */
export function copyClosePrimary(primary: ClosePrimary): ClosePrimary {
  primaryShape(primary);
  const copy = emptyClosePrimary();
  let gap = false;
  for (const stage of closeStages) {
    const row = primary[stage];
    if (row === null) gap = true;
    else {
      valid(!gap && !!row);
      copy[stage] = {
        request: request(stage, row.request),
        response: response(stage, row.response),
      };
    }
  }
  return copy;
}

/** Check all primary slots under the writer lock. Only a retained,
 * unacknowledged winner may still be absent from the primary. */
export function checkClosePrimary(
  state: CloseState,
  custody: CustodyState,
  primary: ClosePrimary,
): void {
  const current = active(state, custody);
  primaryShape(primary);
  for (const stage of closeStages) {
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

function signingIntent(
  state: CloseState,
  custody: CustodyState,
  bytes: Buffer,
  stage: CloseStage,
): CloseSlot {
  valid(closeStages.includes(stage) && stage !== "freeze");
  const saved = active(state, custody)[stage];
  match(!!saved && saved.request.equals(request(stage, bytes)));
  return saved;
}

/** Recheck before each external call, including each signer in a count batch. */
export function guardCloseSigning(
  state: CloseState,
  custody: CustodyState,
  bytes: Buffer,
  stage: CloseStage = "voting",
): void {
  match(signingIntent(state, custody, bytes, stage).response === null);
}

/** An in-flight signer can finish after another reply has already won. */
export function guardCloseCandidate(
  state: CloseState,
  custody: CustodyState,
  bytes: Buffer,
  stage: CloseStage = "voting",
): void {
  signingIntent(state, custody, bytes, stage);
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
  valid(closeStages.includes(stage));
  valid(kind === "begin" || kind === "retain" || kind === "acknowledge");
  const bytes = request(stage, action.request);
  const saved = next[stage];
  if (saved) match(saved.request.equals(bytes));
  if (kind === "begin") {
    if (saved) return next;
    match(next.serial === 3 * closeStages.indexOf(stage));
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
