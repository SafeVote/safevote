// Shared transport checks run before copying into either the worker or Wasm.
import type { Entry, CheckpointTrust, CheckpointResult } from "./format2.ts";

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
    !Array.isArray(path) ||
    path.length > 64 ||
    !(first instanceof Uint8Array) ||
    first.byteLength !== 32 ||
    !(second instanceof Uint8Array) ||
    second.byteLength !== 32
  )
    return undefined;
  const hashes: [Uint8Array, Uint8Array, ...Uint8Array[]] = [first, second];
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
