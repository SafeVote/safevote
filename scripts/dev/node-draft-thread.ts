// Each request starts an isolated instance of the Lean draft reactor.
import { Worker } from "node:worker_threads";
import type { DraftPort } from "../../wasm/draft-worker.ts";

export function nodeDraftThread(): DraftPort {
  const worker = new Worker(new URL("./holder-draft-thread.ts", import.meta.url), {
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
  });
  return {
    subscribe(reply, fail) {
      worker.on("message", reply);
      worker.on("messageerror", fail);
      worker.on("error", fail);
      worker.on("exit", fail);
    },
    postMessage: (job, transfer) => worker.postMessage(job, transfer),
    terminate() {
      void worker.terminate();
    },
  };
}
