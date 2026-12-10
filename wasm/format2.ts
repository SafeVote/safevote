// Experimental, synchronous public-data checks. Supply authenticated module
// bytes and run in a dedicated worker for isolation and cancellation.
import { instantiate } from "./reactor.ts";

export type Entry = "item" | "prefix" | "token" | "text" | "log-entry";
export type Check =
  | { ok: false; error: string }
  | { ok: true; consumed: number; leaf?: Uint8Array };
export type Format2 = {
  check(
    this: void,
    entry: Entry,
    limits: { depth: number; size: number },
    input: Uint8Array,
  ): Check;
  verifyInclusion(
    index: number,
    size: number,
    leaf: Uint8Array,
    path: readonly Uint8Array[],
    root: Uint8Array,
  ): boolean;
  verifyConsistency(
    oldSize: number,
    newSize: number,
    oldRoot: Uint8Array,
    newRoot: Uint8Array,
    path: readonly Uint8Array[],
  ): boolean;
};

type Reactor = {
  memory: WebAssembly.Memory;
  _initialize(this: void): void;
  start(this: void): number;
  malloc(this: void, length: number): number;
  free(this: void, address: number): void;
  check_cbor(
    this: void,
    op: number,
    depth: number,
    limit: number,
    address: number,
    length: number,
  ): number;
  verify_proof(
    this: void,
    op: number,
    a: bigint,
    b: bigint,
    address: number,
    length: number,
  ): number;
};

function isReactor(e: WebAssembly.Exports): e is WebAssembly.Exports & Reactor {
  const functions = ["_initialize", "start", "malloc", "free", "check_cbor", "verify_proof"];
  return (
    e["memory"] instanceof WebAssembly.Memory &&
    Object.keys(e).length === functions.length + 1 &&
    functions.every((name) => typeof e[name] === "function")
  );
}

const entries: readonly Entry[] = ["item", "prefix", "token", "text", "log-entry"];
const maxBytes = 1048576;
const bounded = (value: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

function parseReply(entry: Entry, size: number, reply: string): Check {
  const refusal = /^refuse ([a-z][a-z0-9.-]*)$/.exec(reply);
  if (refusal?.[1]) return { ok: false, error: refusal[1] };
  const answer = /^accept ([1-9][0-9]*)(?: ([0-9a-f]{64}))?$/.exec(reply);
  const consumed = Number(answer?.[1]);
  const hex = answer?.[2];
  if (
    !bounded(consumed, size) ||
    (entry !== "prefix" && consumed !== size) ||
    (entry === "log-entry") !== (hex !== undefined)
  )
    throw Error("wasm-reply");
  if (hex === undefined) return { ok: true, consumed };
  const leaf = new Uint8Array(32);
  for (let i = 0; i < leaf.length; i++) leaf[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return { ok: true, consumed, leaf };
}

/** Checks encoding and Merkle proofs only. Callers must establish root trust separately. */
export async function createFormat2(binary: Uint8Array<ArrayBuffer>): Promise<Format2> {
  const reactor = await instantiate(binary);
  if (!isReactor(reactor)) throw Error("wasm-abi");
  const { memory, _initialize, start, malloc, free, check_cbor, verify_proof } = reactor;
  _initialize();
  if (start() !== 1) throw Error("wasm-init");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let usable = true;
  function withInput<T>(bytes: Uint8Array, run: (address: number, length: number) => T): T {
    if (!usable) throw Error("wasm-unavailable");
    usable = false;
    const length = bytes.byteLength;
    const address = malloc(Math.max(length, 1));
    if (!address) throw Error("wasm-allocation");
    // A trap can leave the runtime inconsistent. Never re-enter a failed instance.
    new Uint8Array(memory.buffer, address, length).set(bytes);
    const result = run(address, length);
    free(address);
    usable = true;
    return result;
  }
  function proof(
    op: number,
    a: number,
    b: number,
    first: Uint8Array,
    second: Uint8Array,
    path: readonly Uint8Array[],
  ): boolean {
    if (
      !bounded(a, Number.MAX_SAFE_INTEGER) ||
      !bounded(b, Number.MAX_SAFE_INTEGER) ||
      !Array.isArray(path) ||
      path.length > 64
    )
      return false;
    const bytes = new Uint8Array((path.length + 2) * 32);
    for (let i = 0; i < bytes.length / 32; i++) {
      const hash: unknown = i === 0 ? first : i === 1 ? second : path[i - 2];
      if (!(hash instanceof Uint8Array) || hash.byteLength !== 32) return false;
      bytes.set(hash, i * 32);
    }
    return withInput(bytes, (address, length) => {
      const result = verify_proof(op, BigInt(a), BigInt(b), address, length);
      if (result !== 0 && result !== 1) throw Error("wasm-reply");
      return result === 1;
    });
  }
  return {
    check(entry, { depth, size }, input) {
      const op = entries.indexOf(entry);
      if (
        op < 0 ||
        !bounded(depth, 64) ||
        !bounded(size, maxBytes) ||
        !(input instanceof Uint8Array) ||
        input.byteLength > maxBytes
      )
        throw RangeError("invalid-format2-input");
      return withInput(input, (address, length) => {
        const result = check_cbor(op, depth, size, address, length);
        const view = new Uint8Array(memory.buffer).subarray(result, result + 256);
        const end = view.indexOf(0);
        if (result <= 0 || end < 0) throw Error("wasm-reply");
        return parseReply(entry, length, decoder.decode(view.subarray(0, end)));
      });
    },
    verifyInclusion: (index, size, leaf, path, root) => proof(0, index, size, leaf, root, path),
    verifyConsistency: (m, n, first, second, path) => proof(1, m, n, first, second, path),
  };
}
