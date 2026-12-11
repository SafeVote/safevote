// One synthetic ballot per worker. The module is authenticated by the host.
// Do not add logging, storage, network access or a public-verifier fallback.
import { instantiate } from "./reactor.ts";
import type { Job } from "./draft-worker.ts";

type Reactor = {
  memory: WebAssembly.Memory;
  _initialize(this: void): void;
  start(): number;
  malloc(length: number): number;
  free(pointer: number): void;
  draft_present(this: void, ...args: number[]): number;
  draft_refresh(this: void, ...args: number[]): number;
  draft_reissue(this: void, ...args: number[]): number;
  draft_select(this: void, ...args: number[]): number;
  draft_begin(this: void, ...args: number[]): number;
  draft_finish(this: void, ...args: number[]): number;
  draft_cancel(this: void): number;
  draft_size(): number;
};
function matches(exports: WebAssembly.Exports): exports is WebAssembly.Exports & Reactor {
  const names = [
    "_initialize",
    "start",
    "malloc",
    "free",
    "draft_present",
    "draft_refresh",
    "draft_reissue",
    "draft_select",
    "draft_begin",
    "draft_finish",
    "draft_cancel",
    "draft_size",
  ];
  return (
    exports["memory"] instanceof WebAssembly.Memory &&
    Object.keys(exports).length === names.length + 1 &&
    names.every((name) => typeof exports[name] === "function")
  );
}
function call(r: Reactor, job: Job): Uint8Array<ArrayBuffer> {
  const pointers: number[] = [];
  const args: number[] = [];
  try {
    for (const field of job.fields) {
      const address = r.malloc(Math.max(1, field.length));
      if (!address) throw Error("wasm-memory");
      pointers.push(address);
      args.push(address, field.length);
      new Uint8Array(r.memory.buffer, address, field.length).set(field);
    }
    const operation = {
      present: r.draft_present,
      refresh: r.draft_refresh,
      reissue: r.draft_reissue,
      begin: r.draft_begin,
      select: r.draft_select,
      finish: r.draft_finish,
      cancel: r.draft_cancel,
    }[job.kind];
    const address = operation(...args);
    const size = r.draft_size();
    if (!address || size < 1 || size > 16 * 1024 * 1024) throw Error("wasm-reply");
    return new Uint8Array(r.memory.buffer, address, size).slice();
  } finally {
    // Best effort only. Lean and the browser can have additional copies.
    for (const [i, address] of pointers.entries()) {
      new Uint8Array(r.memory.buffer, address, job.fields[i]?.length ?? 0).fill(0);
      r.free(address);
    }
  }
}

let active: Reactor | undefined;
let started = false;
export async function runDraftJob(job: Job): Promise<Uint8Array<ArrayBuffer>> {
  try {
    if ("binary" in job) {
      if (started) throw Error("wasm-order");
      started = true;
      if (job.kind === "select") {
        // The channel already owns the deadline and foreground listeners.
        // Termination during hashing cannot start a review on another worker.
        const digest = await crypto.subtle.digest("SHA-256", job.presentation);
        const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(
          "",
        );
        job.fields[5].set(new TextEncoder().encode(hex), job.digestOffset);
      }
      const instance = await instantiate(job.binary);
      if (!matches(instance)) throw Error("wasm-abi");
      const { _initialize } = instance;
      _initialize();
      if (instance.start() !== 1) throw Error("wasm-init");
      active = instance;
    }
    const r = active;
    if (!r) throw Error("wasm-order");
    if (job.kind !== "begin" && job.kind !== "select") active = undefined;
    return call(r, job);
  } finally {
    if (job.kind === "select") job.presentation.fill(0);
    for (const bytes of job.fields) bytes.fill(0);
  }
}
// The Node worker entry point supplies its own message port.
if (typeof globalThis.postMessage === "function") {
  globalThis.addEventListener("message", ({ data }: MessageEvent<Job>) => {
    void runDraftJob(data)
      .then((reply) =>
        globalThis.postMessage({ kind: data.kind, reply }, { transfer: [reply.buffer] }),
      )
      .catch(() => postMessage(null));
  });
  globalThis.addEventListener("messageerror", () => postMessage(null));
}
