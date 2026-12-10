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
  draft_present(...args: number[]): number;
  draft_begin(...args: number[]): number;
  draft_finish(...args: number[]): number;
  draft_cancel(): number;
  draft_size(): number;
};
function matches(exports: WebAssembly.Exports): exports is WebAssembly.Exports & Reactor {
  const names = [
    "_initialize",
    "start",
    "malloc",
    "free",
    "draft_present",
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
    const address =
      job.kind === "present"
        ? r.draft_present(...args)
        : job.kind === "begin"
          ? r.draft_begin(...args)
          : job.kind === "finish"
            ? r.draft_finish(...args)
            : r.draft_cancel();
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
async function run(job: Job) {
  try {
    if (job.kind === "begin" || job.kind === "present") {
      if (started) throw Error("wasm-order");
      started = true;
      const instance = await instantiate(job.binary);
      if (!matches(instance)) throw Error("wasm-abi");
      const { _initialize } = instance;
      _initialize();
      if (instance.start() !== 1) throw Error("wasm-init");
      active = instance;
    }
    const r = active;
    if (!r) throw Error("wasm-order");
    if (job.kind !== "begin") active = undefined;
    const reply = call(r, job);
    globalThis.postMessage({ kind: job.kind, reply }, { transfer: [reply.buffer] });
  } finally {
    for (const bytes of job.fields) bytes.fill(0);
  }
}
globalThis.addEventListener("message", ({ data }: MessageEvent<Job>) => {
  void run(data).catch(() => postMessage(null));
});
globalThis.addEventListener("messageerror", () => postMessage(null));
