// Node's MessagePort already implements the dedicated worker's message API.
// Use the actual browser worker and a fresh Wasm instance on each case.
import { parentPort } from "node:worker_threads";
import { runWorker } from "../../wasm/worker.ts";

if (!parentPort) throw Error("expected-worker");
Object.defineProperty(globalThis, "self", { value: parentPort });
runWorker();
parentPort.start();
