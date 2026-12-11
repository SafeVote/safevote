// Shared transport checks run before copying into either the worker or Wasm.
import {
  reviewShape,
  type ReviewShape,
  sourceOverhead,
} from "../clients/typescript/review-response.ts";
import {
  admissionShape,
  digest,
  object,
  within,
} from "../clients/typescript/admission-response.ts";
import { definitionShape } from "../clients/typescript/definition-response.ts";
import { amendedTallyShape, tallyLimit, tallyShape } from "../clients/typescript/tally-response.ts";
import type {
  Entry,
  CheckpointTrust,
  CheckpointResult,
  ReceiptResult,
  RecordedResult,
  ExtensionResult,
  MyRecordingResult,
} from "./format2.ts";

const entries: readonly Entry[] = ["item", "prefix", "token", "text", "log-entry"];
export const maxBytes: number = 1048576;
export const bounded = (value: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

export function checkOperation(
  entry: Entry,
  depth: number,
  size: number,
  input: Uint8Array,
): number {
  const op = entries.indexOf(entry);
  if (
    op < 0 ||
    !bounded(depth, 64) ||
    !bounded(size, maxBytes) ||
    !(input instanceof Uint8Array) ||
    input.byteLength > maxBytes
  )
    throw RangeError("invalid-format2-input");
  return op;
}

export function proofInputs(
  a: number,
  b: number,
  first: Uint8Array,
  second: Uint8Array,
  path: readonly Uint8Array[],
): [Uint8Array, Uint8Array, ...Uint8Array[]] | undefined {
  if (
    !bounded(a, Number.MAX_SAFE_INTEGER) ||
    !bounded(b, Number.MAX_SAFE_INTEGER) ||
    !(first instanceof Uint8Array) ||
    first.byteLength !== 32 ||
    !(second instanceof Uint8Array) ||
    second.byteLength !== 32
  )
    return undefined;
  const hashes = proofPath(path);
  return hashes ? [first, second, ...hashes] : undefined;
}

function proofPath(path: readonly Uint8Array[]): Uint8Array[] | undefined {
  if (!Array.isArray(path) || path.length > 64) return undefined;
  const hashes: Uint8Array[] = [];
  const count = path.length;
  for (let i = 0; i < count; i++) {
    const hash: unknown = path[i];
    if (!(hash instanceof Uint8Array) || hash.byteLength !== 32) return undefined;
    hashes.push(hash);
  }
  return hashes;
}

// Copy just the observed range. A growable shared buffer can change between
// validation and copying. Never post the caller’s original backing store.
export function snapshot(input: Uint8Array, limit: number): Uint8Array<ArrayBuffer> {
  if (!(input instanceof Uint8Array)) throw RangeError("invalid-format2-input");
  const length = input.byteLength;
  if (length > limit) throw RangeError("invalid-format2-input");
  return new Uint8Array(new Uint8Array(input.buffer, input.byteOffset, length));
}

// A policy comes from independent trust configuration. Pass bounded fields
// through unchanged, including unknown keys for Lean to refuse.
export function checkpointInput(
  { origin, intake, witnesses, threshold }: CheckpointTrust,
  signed: Uint8Array,
): { trust: CheckpointTrust; note: Uint8Array<ArrayBuffer> } {
  if (!Array.isArray(witnesses) || witnesses.length > 256 || !bounded(threshold, 256))
    throw RangeError("invalid-format2-input");
  const note = snapshot(signed, maxBytes);
  const pinned = [];
  const count = witnesses.length;
  for (let i = 0; i < count; i++) {
    const w: unknown = witnesses[i];
    if (
      !w ||
      typeof w !== "object" ||
      !("name" in w) ||
      !(w.name instanceof Uint8Array) ||
      !("key" in w) ||
      !(w.key instanceof Uint8Array)
    )
      throw RangeError("invalid-format2-input");
    pinned.push({ name: snapshot(w.name, 255), key: snapshot(w.key, 4096) });
  }
  return {
    trust: {
      origin: snapshot(origin, 255),
      intake: snapshot(intake, 4096),
      witnesses: pinned,
      threshold,
    },
    note,
  };
}

// Check the bounded shape of Lean’s success reply at both interop boundaries.
// Indices are in policy order. Lean alone decides whether quorum was reached.
export function checkpointResult(
  size: unknown,
  root: unknown,
  indices: unknown,
  count: number,
  threshold: number,
): CheckpointResult {
  if (
    typeof size !== "number" ||
    !bounded(size, Number.MAX_SAFE_INTEGER) ||
    !(root instanceof Uint8Array) ||
    root.byteLength !== 32 ||
    !Array.isArray(indices) ||
    threshold === 0 ||
    indices.length < threshold ||
    indices.length > count
  )
    throw Error("wasm-reply");
  const cosigners: number[] = [];
  let previous = -1;
  for (const index of indices) {
    if (typeof index !== "number" || !bounded(index, count - 1) || index <= previous)
      throw Error("wasm-reply");
    cosigners.push(index);
    previous = index;
  }
  return { ok: true, size, root: snapshot(root, 32), cosigners };
}

export function receiptInput(
  policy: CheckpointTrust,
  raw: Uint8Array,
  index: number,
  path: readonly Uint8Array[],
  signed: Uint8Array,
): {
  trust: CheckpointTrust;
  note: Uint8Array<ArrayBuffer>;
  entry: Uint8Array<ArrayBuffer>;
  proof: Uint8Array[];
} {
  const hashes = proofPath(path);
  if (!hashes || !bounded(index, Number.MAX_SAFE_INTEGER))
    throw RangeError("invalid-format2-input");
  const entry = snapshot(raw, maxBytes);
  const proof = hashes.map((h) => snapshot(h, 32));
  return { ...checkpointInput(policy, signed), entry, proof };
}

export function receiptResult(
  checkpoint: CheckpointResult,
  expected: number,
  index: unknown,
  leaf: unknown,
): ReceiptResult {
  if (!checkpoint.ok) return checkpoint;
  if (
    index !== expected ||
    expected >= checkpoint.size ||
    !(leaf instanceof Uint8Array) ||
    leaf.byteLength !== 32
  )
    throw Error("wasm-reply");
  return { ...checkpoint, index: expected, leaf: snapshot(leaf, 32) };
}

// The proof bundle is opaque to the host. Only the two independently
// supplied 32-byte pins precede it, with the mode passed out of band.
function pinnedFrame(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  length: number,
): Uint8Array<ArrayBuffer> {
  if (
    (mode !== "test" && mode !== "live") ||
    !(definitionPin instanceof Uint8Array) ||
    definitionPin.byteLength !== 32 ||
    !(electionCode instanceof Uint8Array) ||
    electionCode.byteLength !== 32
  )
    throw RangeError("invalid-format2-input");
  const bytes = new Uint8Array(64 + length);
  bytes.set(new Uint8Array(definitionPin.buffer, definitionPin.byteOffset, 32));
  bytes.set(new Uint8Array(electionCode.buffer, electionCode.byteOffset, 32), 32);
  return bytes;
}

function evidenceLength(evidence: Uint8Array, limit = 4 * maxBytes): number {
  if (!(evidence instanceof Uint8Array)) throw RangeError("invalid-format2-input");
  const length = evidence.byteLength;
  if (length > limit) throw RangeError("invalid-format2-input");
  return length;
}

export function packetInput(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const length = evidenceLength(evidence, tallyLimit);
  const bytes = pinnedFrame(mode, definitionPin, electionCode, length);
  bytes.set(new Uint8Array(evidence.buffer, evidence.byteOffset, length), 64);
  return bytes;
}

type PendingShape = { position: number; root: string; size: number };

// Only the public head and expected position survive into the response
// validator. The transferable copy owns just the submitted byte range.
export function pendingInput(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  input: Uint8Array,
): { bytes: Uint8Array<ArrayBuffer>; shape: PendingShape | undefined } {
  const length = evidenceLength(input, 72 + 2 * tallyLimit);
  const bytes = pinnedFrame(mode, definitionPin, electionCode, length);
  bytes.set(new Uint8Array(input.buffer, input.byteOffset, length), 64);
  const invalid = { bytes, shape: undefined };
  if (mode !== "test" || length < 72) return invalid;
  const view = new DataView(bytes.buffer, 64);
  const position = view.getUint32(0);
  const ballot = view.getUint32(68);
  const history = bytes.subarray(64 + 72 + ballot);
  if (
    position === 0 ||
    position >= 256 ||
    !ballot ||
    ballot > tallyLimit ||
    history.length < 40 ||
    history.length > tallyLimit ||
    view.getUint32(72) !== 0x53564231 ||
    view.getUint32(72 + ballot) !== 0x53564131
  )
    return invalid;
  const root = Array.from(bytes.subarray(68, 100), (b) => b.toString(16).padStart(2, "0")).join("");
  return { bytes, shape: { position, root, size: admissionShape(history).size } };
}

export function pendingResponse(value: unknown, shape: PendingShape | undefined): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= 256) {
    const bytes = snapshot(value, 256);
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      if (/^refuse [a-z][a-z0-9.-]{0,62}$/.test(text)) return bytes;
      const report: unknown = JSON.parse(text);
      if (
        shape &&
        object(report) &&
        Object.keys(report).length === 5 &&
        JSON.stringify(report) === text &&
        report["position"] === shape.position &&
        report["size"] === shape.size &&
        within(shape.size, 256) &&
        digest(report["root"]) &&
        within(report["revision"], 256) &&
        report["revision"] > 0
      ) {
        const status = report["status"];
        if (status === "pending" && shape.size === shape.position && report["root"] === shape.root)
          return bytes;
        if ((status === "exact" || status === "occupied") && shape.size > shape.position)
          return bytes;
      }
    } catch {
      // Never include reply text or ballot inputs in a bridge error.
    }
  }
  throw Error("wasm-reply");
}

export function recordedInput(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const length = evidenceLength(evidence);
  const bytes = pinnedFrame(mode, definitionPin, electionCode, length);
  bytes.set(new Uint8Array(evidence.buffer, evidence.byteOffset, length), 64);
  return bytes;
}

// Both comparisons frame the first length as a big-endian u32. Validate
// both packet sizes before allocating or copying either packet.
function pairInput(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  earlier: Uint8Array,
  later: Uint8Array,
  limit: number,
): { bytes: Uint8Array<ArrayBuffer>; a: number; b: number } {
  const a = evidenceLength(earlier, limit);
  const b = evidenceLength(later, limit);
  if (!a || !b) throw RangeError("invalid-format2-input");
  const bytes = pinnedFrame(mode, definitionPin, electionCode, 4 + a + b);
  const view = new DataView(bytes.buffer);
  view.setUint32(64, a);
  bytes.set(new Uint8Array(earlier.buffer, earlier.byteOffset, a), 68);
  bytes.set(new Uint8Array(later.buffer, later.byteOffset, b), 68 + a);
  return { bytes, a, b };
}

export type AgreementKind =
  | "agreement"
  | "amended-agreement"
  | "agreement-report"
  | "amended-agreement-report";

export function agreementInput(
  kind: AgreementKind,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  left: Uint8Array,
  right: Uint8Array,
): { bytes: Uint8Array<ArrayBuffer>; leftSize: number; rightSize: number } {
  const { bytes, a } = pairInput(mode, definitionPin, electionCode, left, right, tallyLimit);
  const shape =
    kind === "amended-agreement" || kind === "amended-agreement-report"
      ? amendedTallyShape
      : tallyShape;
  return {
    bytes,
    leftSize: shape(bytes.subarray(68, 68 + a)).size,
    rightSize: shape(bytes.subarray(68 + a)).size,
  };
}

// A review adds an independently supplied SVR1 policy before the pair.
// Snapshot all inputs and derive the reply constraints from those exact bytes,
// before transferring the buffer. Lean alone interprets the policy and records.
export function reviewInput(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  policy: Uint8Array,
  left: Uint8Array,
  right: Uint8Array,
): { bytes: Uint8Array<ArrayBuffer>; shape: ReviewShape } {
  const n = evidenceLength(policy, 4191);
  if (n !== 29 && n !== 4191) throw RangeError("invalid-format2-input");
  const limit = tallyLimit + (n === 4191 ? sourceOverhead : 0);
  const a = evidenceLength(left, limit);
  const b = evidenceLength(right, limit);
  if (!a || !b) throw RangeError("invalid-format2-input");
  const bytes = pinnedFrame(mode, definitionPin, electionCode, 8 + n + a + b);
  const view = new DataView(bytes.buffer);
  view.setUint32(64, n);
  bytes.set(new Uint8Array(policy.buffer, policy.byteOffset, n), 68);
  view.setUint32(68 + n, a);
  const start = 72 + n;
  bytes.set(new Uint8Array(left.buffer, left.byteOffset, a), start);
  bytes.set(new Uint8Array(right.buffer, right.byteOffset, b), start + a);
  return {
    bytes,
    shape: reviewShape(
      bytes.subarray(68, 68 + n),
      bytes.subarray(start, start + a),
      bytes.subarray(start + a),
    ),
  };
}

// Mirror the native verify-extension framing. Capture the two advertised
// entry counts from the bounded snapshot before transferring its buffer.
export function extensionInput(
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  earlier: Uint8Array,
  later: Uint8Array,
): { bytes: Uint8Array<ArrayBuffer>; first: number; second: number } {
  const { bytes, a, b } = pairInput(
    mode,
    definitionPin,
    electionCode,
    earlier,
    later,
    4 * maxBytes,
  );
  const view = new DataView(bytes.buffer);
  return {
    bytes,
    first: a < 24 ? -1 : view.getUint32(72),
    second: b < 24 ? -1 : view.getUint32(72 + a),
  };
}

export function extensionResult(value: unknown, first: number, second: number): ExtensionResult {
  if (value && typeof value === "object" && "ok" in value) {
    if (
      value.ok === false &&
      "error" in value &&
      typeof value.error === "string" &&
      /^[a-z][a-z0-9.-]{0,127}$/.test(value.error) &&
      Object.keys(value).length === 2
    )
      return { ok: false, error: value.error };
    if (
      value.ok === true &&
      Object.keys(value).length === 5 &&
      "earlierSize" in value &&
      value.earlierSize === first &&
      first > 0 &&
      "laterSize" in value &&
      value.laterSize === second &&
      second >= first &&
      second <= 4096 &&
      "earlierRoot" in value &&
      value.earlierRoot instanceof Uint8Array &&
      value.earlierRoot.byteLength === 32 &&
      "laterRoot" in value &&
      value.laterRoot instanceof Uint8Array &&
      value.laterRoot.byteLength === 32
    ) {
      const earlierRoot = snapshot(value.earlierRoot, 32);
      const laterRoot = snapshot(value.laterRoot, 32);
      if (first === second && !earlierRoot.every((byte, i) => byte === laterRoot[i]))
        throw Error("wasm-reply");
      return { ok: true, earlierRoot, earlierSize: first, laterRoot, laterSize: second };
    }
  }
  throw Error("wasm-reply");
}

// Snapshot the requested position before transferring the buffer. Lean
// reports truncated framing, which can never produce a successful reply.
export function requestedPosition(bytes: Uint8Array): number {
  return bytes.byteLength < 88 ? -1 : new DataView(bytes.buffer, bytes.byteOffset).getUint32(64);
}

// Pins, a u32 length, then the signed definition history. The selected
// ballot header must be the last entry in that history.
export function amendedPosition(bytes: Uint8Array): number {
  if (bytes.length < 68) return -1;
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(64);
  if (length > bytes.length - 68) return -1;
  return definitionShape(bytes.subarray(68, 68 + length)).entryCount - 1;
}

export function recordedResult(
  tracker: unknown,
  root: unknown,
  index: unknown,
  expected: number,
): RecordedResult {
  if (
    !(tracker instanceof Uint8Array) ||
    tracker.byteLength !== 32 ||
    !(root instanceof Uint8Array) ||
    root.byteLength !== 32 ||
    typeof index !== "number" ||
    !bounded(index, 4095) ||
    index !== expected ||
    Object.is(index, -0)
  )
    throw Error("wasm-reply");
  return { ok: true, tracker: snapshot(tracker, 32), root: snapshot(root, 32), index };
}

// Capture the local receipt before dispatch. Only the public evidence goes
// to the verifier. A failed Lean check always keeps its original refusal.
export function savedTrackerCheck(
  saved: Uint8Array,
): (result: RecordedResult) => MyRecordingResult {
  if (!(saved instanceof Uint8Array) || saved.byteLength !== 32)
    throw RangeError("invalid-format2-input");
  const expected = new Uint8Array(new Uint8Array(saved.buffer, saved.byteOffset, 32));
  return (result) => {
    if (result.ok && !expected.every((byte, i) => byte === result.tracker[i]))
      return { ok: false, source: "host", error: "host.tracker-mismatch" };
    return result;
  };
}
