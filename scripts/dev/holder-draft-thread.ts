// One private Lean draft instance for this worker's lifetime.
import { parentPort } from "node:worker_threads";
import { disposeDraft, runDraftJob } from "../../wasm/draft-thread.ts";
import type { Job } from "../../wasm/draft-worker.ts";

const port = parentPort;
if (!port) throw Error("wasm-worker");
const fail = () => {
  disposeDraft();
  port.postMessage(null);
};
port.on("message", (job: Job) => {
  void runDraftJob(job)
    .then((reply) => {
      try {
        return port.postMessage({ kind: job.kind, reply }, [reply.buffer]);
      } finally {
        if (reply.byteLength) reply.fill(0);
      }
    })
    .catch(fail);
});
port.on("messageerror", fail);
