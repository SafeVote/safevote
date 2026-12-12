// This module is bundled only for a fresh, disposable test worker. Its ABI
// adapter supplies the synthetic draft job with the actual HACL* probe memory.
import { runDraftJob } from "./draft-thread.ts";
import { instantiate } from "./reactor.ts";

let operation = 0;
export type Phase = "normal" | "pre-wipe" | "during";
let phase: Phase = "normal";
let memory: WebAssembly.Memory | undefined;
let wroteScratch = false;
let reachedTrap = false;

function ensure(ok: boolean, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}

function zeroed(bytes: Uint8Array): boolean {
  return bytes.every((value) => value === 0);
}

function isScratch(value: WebAssembly.ExportValue | undefined): value is (op: number) => void {
  return typeof value === "function";
}

function isAddress(value: WebAssembly.ExportValue | undefined): value is () => number {
  return typeof value === "function";
}

function unexpected(): never {
  throw Error("unexpected-probe-call");
}

function empty(): Uint8Array<ArrayBuffer> {
  return new Uint8Array();
}

/** The test bundle substitutes this import only for draft-thread's instantiator. */
export async function probeReactor(binary: Uint8Array<ArrayBuffer>): Promise<WebAssembly.Exports> {
  const api = await instantiate(binary);
  const mem = api["memory"];
  const stack = api["__stack_pointer"];
  const scratch = api["scratch"];
  const initialize = api["_initialize"];
  ensure(
    mem instanceof WebAssembly.Memory &&
      stack instanceof WebAssembly.Global &&
      isScratch(scratch) &&
      typeof initialize === "function",
    "probe-abi",
  );
  const siteAddress = api["probe_site_address"];
  const marker = isAddress(siteAddress) ? siteAddress() : undefined;
  ensure(phase !== "during" || marker !== undefined, "missing-kernel-marker");
  memory = mem;
  const top = Number(stack.value) - 256;
  const frameSize = 16384;
  ensure(top > 2 * frameSize, "probe-stack");
  const page = mem.grow(1) * 65536;
  new Uint8Array(mem.buffer)[page] = 123; // one public response byte
  let allocated = page + 1;
  return {
    memory: mem,
    _initialize: initialize,
    start: () => 1,
    malloc: (length: number) => {
      const next = allocated;
      allocated += length;
      return next;
    },
    free: () => {},
    draft_size: () => 1,
    draft_begin: unexpected,
    draft_select: unexpected,
    draft_finish: unexpected,
    draft_reissue: unexpected,
    draft_cancel: unexpected,
    draft_refresh: unexpected,
    draft_challenge: unexpected,
    draft_present: () => {
      stack.value = top;
      scratch(0);
      // Supply the nonzero public operands that the previous stages produced.
      for (let prior = 1; prior < operation; prior++) scratch(prior);
      const guarded = new Uint8Array(mem.buffer, top - 2 * frameSize, 2 * frameSize + 256);
      guarded.fill(0xa5);
      const frame = guarded.subarray(frameSize, frameSize * 2);
      try {
        const selector = { normal: 0, "pre-wipe": 8, during: 16 }[phase];
        scratch(operation + selector);
      } catch (error) {
        reachedTrap = error instanceof WebAssembly.RuntimeError;
        throw error;
      } finally {
        if (marker !== undefined) {
          const site = new DataView(mem.buffer).getUint32(marker, true);
          ensure(site === (phase === "during" ? operation : 0), "wrong-kernel-marker");
        }
        wroteScratch = frame.some((b) => b !== 0xa5);
        ensure(
          guarded.subarray(0, frameSize).every((b) => b === 0xa5) &&
            guarded.subarray(2 * frameSize).every((b) => b === 0xa5),
          "probe-guards",
        );
        ensure(!zeroed(new Uint8Array(mem.buffer)), "missing-dirty-control");
      }
      scratch(4);
      ensure(zeroed(frame), "normal-stack-clear");
      scratch(5);
      return page;
    },
  };
}

export async function measure(
  binary: Uint8Array<ArrayBuffer>,
  op: number,
  requested: Phase,
): Promise<{ pages: number; replyBytes: number }> {
  operation = op;
  phase = requested;
  const trap = phase !== "normal";
  let replyBytes = 0;
  try {
    const reply = await runDraftJob({
      kind: "present",
      binary,
      fields: [empty(), empty(), empty(), empty(), empty()],
    });
    ensure(!trap && reply.length === 1 && reply[0] === 123, "unexpected-probe-reply");
    replyBytes = reply.length;
  } catch (e) {
    if (!trap || !reachedTrap || !(e instanceof WebAssembly.RuntimeError)) throw e;
  }
  ensure(wroteScratch && reachedTrap === trap, "kernel-outcome");
  ensure(
    memory instanceof WebAssembly.Memory && zeroed(new Uint8Array(memory.buffer)),
    "retained-pages",
  );
  return { pages: memory.buffer.byteLength / 65536, replyBytes };
}
