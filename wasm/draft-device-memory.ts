// Test-page transport only. A display worker and a separate review worker
// run in sequence. Wasm linear memory can grow but cannot shrink, so the
// last reading includes growth since instantiation, even across free().
import type { DraftPort } from "./draft-worker.ts";

export interface LinearBytes {
  initial: number;
  display: number;
  prepare: number;
  finish: number;
  highWater: number;
}

function capacity(bytes: unknown): bytes is number {
  return (
    typeof bytes === "number" && bytes > 0 && bytes <= 256 * 1024 * 1024 && bytes % 65536 === 0
  );
}

export function draftMemory(
  thread: string,
  controller: AbortController,
): { open: () => DraftPort; report(): LinearBytes } {
  const samples: number[] = [];
  let initial: number | undefined;
  // A custom DraftPort owns the foreground checks normally made for a
  // browser source. The page also aborts the trial on hide, exit or freeze.
  function foreground() {
    if (document.hidden) controller.abort();
    return !controller.signal.aborted;
  }
  function open(): DraftPort {
    if (!foreground()) throw new DOMException("Cancelled", "AbortError");
    const url = URL.createObjectURL(new Blob([thread], { type: "text/javascript" }));
    let worker: Worker;
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    return {
      subscribe(reply, fail) {
        worker.addEventListener("error", (event) => {
          event.preventDefault();
          fail();
        });
        worker.addEventListener("messageerror", fail);
        worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
          if (!foreground()) return;
          if (
            !data ||
            typeof data !== "object" ||
            !("initial" in data) ||
            !("linear" in data) ||
            !capacity(data.initial) ||
            !capacity(data.linear) ||
            data.linear < data.initial ||
            (initial !== undefined && initial !== data.initial)
          )
            return fail();
          initial = data.initial;
          samples.push(data.linear);
          reply(data);
        });
      },
      postMessage(job, transfer) {
        if (foreground()) worker.postMessage(job, transfer);
      },
      terminate: () => worker.terminate(),
    };
  }
  function report(): LinearBytes {
    const [display, prepare, finish] = samples;
    if (samples.length !== 3 || !initial || !display || !prepare || !finish || finish < prepare)
      throw Error("invalid-measurement");
    return { initial, display, prepare, finish, highWater: Math.max(display, finish) };
  }
  return { open, report };
}
