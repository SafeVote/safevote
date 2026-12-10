// Shared transport checks run before copying into either the worker or Wasm.
import type { Entry } from "./format2.ts";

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
