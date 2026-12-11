// One private Lean draft instance for this worker's lifetime.
import { parentPort } from "node:worker_threads";
import { runDraftJob } from "../../wasm/draft-thread.ts";
import type { Job } from "../../wasm/draft-worker.ts";

const port = parentPort;
if (!port) throw Error("wasm-worker");
port.on("message", (job: Job) => {
  void runDraftJob(job)
    .then((reply) => port.postMessage({ kind: job.kind, reply }, [reply.buffer]))
    .catch(() => port.postMessage(null));
});
port.on("messageerror", () => port.postMessage(null));
