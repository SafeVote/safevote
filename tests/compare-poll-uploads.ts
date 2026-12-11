// Compare already authenticated aggregate reports. No network access or
// identity information. Different verifier digests are surfaced explicitly.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkPollLoad } from "./check-poll-load.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";

function integer(value: unknown) {
  assert(typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
  return value;
}

function ms(value: unknown) {
  assert(typeof value === "number" && Number.isFinite(value) && value >= 0);
  return value;
}

interface Measurements {
  supervisorPeakIncreaseBytes: number;
  groupPeakBeforeBytes: number;
  groupPeakAfterBytes: number;
  periods: number;
  throttledPeriods: number;
  throttledUsec: number;
  refusalMs: number;
  recoveryMs: number;
}

function sample(raw: unknown) {
  const report = fieldsOf(raw);
  const backend = textOf(report["backend"]);
  const count = integer(fieldsOf(report["newBallots"])["accepted"]);
  checkPollLoad(raw, backend, count + "-uploads");
  const verifier = textOf(report["binarySha256"]);
  assert.match(verifier, /^[a-f0-9]{64}$/);
  const host = fieldsOf(report["host"]);
  assert(host["os"] === "linux" && host["arch"] === "x64");
  const uploads = fieldsOf(report["concurrentUploads"]);
  const rss = fieldsOf(report["supervisorMaxRssBytes"]);
  const group = fieldsOf(uploads["pollCgroup"]);
  const opening = integer(report["openingBytes"]);
  const committed = integer(report["committedBytes"]);
  assert(opening > 0 && committed > opening);
  const workload = {
    backend,
    count,
    opening,
    committed,
    wireBytes: integer(uploads["wireBytes"]),
    node: textOf(host["node"]),
    kernel: textOf(host["release"]),
    parallelism: integer(host["parallelism"]),
    postgres: backend === "postgres" && textOf(fieldsOf(report["postgres"])["version"]),
  };
  return {
    workload,
    verifier,
    measurements: {
      supervisorPeakIncreaseBytes: integer(rss["afterUpload"]) - integer(rss["beforeUpload"]),
      groupPeakBeforeBytes: integer(group["beforePeakBytes"]),
      groupPeakAfterBytes: integer(group["afterPeakBytes"]),
      periods: integer(group["periods"]),
      throttledPeriods: integer(group["throttledPeriods"]),
      throttledUsec: integer(group["throttledUsec"]),
      refusalMs: ms(uploads["refusalMs"]),
      recoveryMs: ms(fieldsOf(report["recovery"])["elapsedMs"]),
    },
  };
}

export function compareUploads(
  before: unknown,
  after: unknown,
): {
  backend: string;
  voters: number;
  wireBytes: number;
  sameVerifier: boolean;
  before: Measurements;
  after: Measurements;
} {
  const a = sample(before);
  const b = sample(after);
  assert.deepEqual(a.workload, b.workload, "Incompatible upload workloads");
  return {
    backend: a.workload.backend,
    voters: a.workload.count,
    wireBytes: a.workload.wireBytes,
    sameVerifier: a.verifier === b.verifier,
    before: a.measurements,
    after: b.measurements,
  };
}

function load(i: number) {
  return parse(readFileSync(item(process.argv, i), "utf8"));
}

if (import.meta.main) {
  try {
    assert.equal(process.argv.length, 4);
    console.log(JSON.stringify(compareUploads(load(2), load(3)), null, 2));
  } catch {
    // Never quote paths, unexpected labels, or input data on failure.
    console.error("Expected two comparable Linux upload reports");
    process.exitCode = 1;
  }
}
