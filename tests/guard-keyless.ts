// Preloaded only in keyless recovery tests. A signing process or draft worker is a test failure.
import { spawn } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { Worker } from "node:worker_threads";

for (const channel of ["child_process", "worker_threads"]) {
  subscribe(channel, () => process.exit(91));
}

// Exercise each actual notification before running a guarded recovery.
if (import.meta.main) {
  if (process.argv[2] === "child") spawn(process.execPath, ["--version"]);
  else if (process.argv[2] === "worker") {
    const worker = new Worker(new URL(import.meta.url), { execArgv: [] });
    await worker.terminate();
  } else throw Error("Expected child or worker");
}
