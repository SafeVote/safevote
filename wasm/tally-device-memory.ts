// Local to one trial of the public device page. The ordinary worker host
// still owns job sequencing, reply validation, deadlines and termination.
import { sampleMemory } from "./device-memory.ts";

interface TallyBytes {
  initial: number;
  ready: number;
  tally: number;
  agreement?: number;
  highWater: number;
}

export function tallyMemory(): { worker: typeof Worker; report(pair: boolean): TallyBytes } {
  const samples: number[] = [];
  let initial: number | undefined;
  class MeasuredWorker extends Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        const sample = sampleMemory(data);
        // report() requires a valid sample for every worker reply.
        if (!sample || (initial !== undefined && initial !== sample.initial)) return;
        initial = sample.initial;
        samples.push(sample.linear);
      });
    }
  }
  function report(pair: boolean): TallyBytes {
    // One reactor runs startup, tally and (optionally) agreement. A Wasm
    // memory can grow but cannot shrink, so the last reading is its peak.
    const [ready, tally, agreement] = samples;
    if (
      !initial ||
      samples.length !== (pair ? 3 : 2) ||
      !ready ||
      !tally ||
      tally < ready ||
      (pair && (!agreement || agreement < tally))
    )
      throw Error("invalid-measurement");
    return {
      initial,
      ready,
      tally,
      ...(agreement === undefined ? {} : { agreement }),
      highWater: agreement ?? tally,
    };
  }
  return { worker: MeasuredWorker, report };
}
