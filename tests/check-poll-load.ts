// Only publish a completed, quota-measured run of the requested workload.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fieldsOf, item, parse } from "./helpers.ts";

export function checkPollLoad(raw: unknown, backend: string, workload: string): void {
  assert.match(backend, /^(sqlite|postgres)$/);
  assert.match(workload, /^(8|16)(-race)?$/);
  const [count, mode] = workload.split("-");
  const report = fieldsOf(raw);
  assert.equal(report["backend"], backend);
  const result = fieldsOf(report["newBallots"]);
  assert.equal(result["accepted"], Number(count));
  assert.equal(result["verifiedReceipts"], Number(count));
  if (mode === "race") assert.equal(fieldsOf(result["race"])["width"], 3);
  else assert.equal(result["race"], undefined);
  const lifetime = fieldsOf(report["pollCgroupBeforeShutdown"]);
  const timed = fieldsOf(result["pollCgroup"]);
  const peak = lifetime["peakMemoryBytes"];
  assert(typeof peak === "number" && Number.isSafeInteger(peak) && peak > 0);
  for (const key of [
    "cpuUsec",
    "periods",
    "throttledPeriods",
    "throttledUsec",
    "memoryMaxEvents",
    "oomEvents",
    "oomKills",
    "taskMaxEvents",
  ]) {
    const delta = timed[key],
      total = lifetime[key];
    assert(typeof delta === "number" && Number.isSafeInteger(delta) && delta >= 0, key);
    assert(typeof total === "number" && Number.isSafeInteger(total) && total >= delta, key);
  }
}

if (import.meta.main)
  checkPollLoad(parse(readFileSync(0, "utf8")), item(process.argv, 2), item(process.argv, 3));
