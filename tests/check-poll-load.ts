// Only publish a completed, quota-measured run of the requested workload.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fieldsOf, item, parse } from "./helpers.ts";

// The supervisor reports only fixed operation labels and aggregate numbers.
// A reused check can have zero calls. Its duration must be zero as well.
function checkProfile(raw: unknown, count: number) {
  const profile = fieldsOf(raw);
  assert.equal(Object.keys(profile).length, 2);
  const perHalf = count / 2;
  const stages = [
    "cast",
    "other",
    "intake",
    "witness",
    "verify-window",
    "verify-admissions",
    "verify-admission-prefix",
    "propose-recording",
    "check-recording",
    "prepare-checkpoint",
    "verify-checkpoint-part",
    "finish-checkpoint",
  ];
  for (const half of ["firstHalf", "secondHalf"]) {
    const totals = fieldsOf(profile[half]);
    assert.equal(Object.keys(totals).length, stages.length);
    let elapsed = 0,
      parts = 0;
    for (const name of stages) {
      const stage = fieldsOf(totals[name]);
      assert.equal(Object.keys(stage).length, 2);
      const calls = stage["calls"],
        ms = stage["wallMs"];
      assert(typeof calls === "number" && Number.isSafeInteger(calls) && calls >= 0);
      assert(typeof ms === "number" && Number.isFinite(ms) && ms >= 0);
      if (!calls) assert(ms === 0);
      if (["cast", "other", "intake", "witness"].includes(name)) assert(calls === perHalf);
      // Every fresh ballot in this sequential workload gets independent
      // service and signer proposals, then one verified confirmation.
      if (name === "propose-recording") assert.equal(calls, 2 * perHalf);
      if (name === "check-recording") assert.equal(calls, perHalf);
      if (name === "cast") elapsed = ms;
      else parts += ms;
    }
    // Each aggregate, including the total, rounds independently to 0.01 ms.
    assert(elapsed > 0 && Math.abs(elapsed - parts) <= stages.length * 0.005 + 1e-8);
  }
}

// The Node process reports cumulative maxRSS in KiB converted to bytes.
// Its high-water mark may stay flat even during a large upload.
function checkSupervisorMemory(raw: unknown) {
  const readings = fieldsOf(raw);
  const phases = ["ready", "beforeBatch", "afterBatch", "beforeUpload", "afterUpload", "recovered"];
  assert.equal(Object.keys(readings).length, phases.length);
  let previous = 0;
  for (const phase of phases) {
    const bytes = readings[phase];
    assert(typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0);
    assert(bytes % 1024 === 0 && bytes >= previous);
    previous = bytes;
  }
}

export function checkPollLoad(raw: unknown, backend: string, workload: string): void {
  assert.match(backend, /^(sqlite|postgres)$/);
  assert.match(workload, /^(8|16)(-(race|profile))?$/);
  const [count, mode] = workload.split("-");
  const report = fieldsOf(raw);
  assert.equal(report["backend"], backend);
  const result = fieldsOf(report["newBallots"]);
  assert.equal(result["accepted"], Number(count));
  assert.equal(result["verifiedReceipts"], Number(count));
  if (mode === "race") assert.equal(fieldsOf(result["race"])["width"], 3);
  else assert.equal(result["race"], undefined);
  if (mode === "profile") {
    checkProfile(report["admissionProfile"], Number(count));
    checkSupervisorMemory(report["supervisorMaxRssBytes"]);
  } else {
    assert(!("admissionProfile" in report));
    assert(!("supervisorMaxRssBytes" in report));
  }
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

if (import.meta.main) {
  try {
    checkPollLoad(parse(readFileSync(0, "utf8")), item(process.argv, 2), item(process.argv, 3));
  } catch {
    // A parser or assertion diagnostic could quote the rejected input.
    console.error("Invalid poll measurement");
    process.exitCode = 1;
  }
}
