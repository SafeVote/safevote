// Only publish a completed, quota-measured run of the requested workload.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkedPreparations } from "./measure-poll-mixed.ts";
import { checkChildReport } from "./measure-proposal-child.ts";
import { checkSlotMemory } from "./measure-poll-memory.ts";
import { checkedStorage } from "./measure-poll-storage.ts";
import { fieldsOf, item, parse } from "./helpers.ts";

// The supervisor reports only fixed operation labels and aggregate numbers.
// A reused check can have zero calls. Its duration must be zero as well.
function checkProfile(raw: unknown, count: number) {
  const profile = fieldsOf(raw);
  assert.equal(Object.keys(profile).length, 2);
  const perHalf = count / 2;
  // Require one schema across both halves. Older runs used a one-shot
  // signer. New runs partition two concurrent intervals and a final reply.
  const parallel = "proposal-overlap" in fieldsOf(profile["firstHalf"]);
  const split = [
    "proposal-stream-prepare-only",
    "recording-stream-proposal-only",
    "proposal-overlap",
  ];
  const stages = [
    "cast",
    "other",
    "intake",
    "witness",
    "verify-window",
    "verify-admissions",
    "verify-admission-prefix",
    ...(parallel
      ? [...split, "proposal-stream-finish"]
      : ["propose-recording", "recording-stream-proposal"]),
    "recording-stream-confirm",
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
      // Only the three history checks can be reused. Each fresh cast
      // independently verifies both checkpoint signatures before assembly.
      if (!["verify-window", "verify-admissions", "verify-admission-prefix"].includes(name)) {
        assert.equal(calls, name === "verify-checkpoint-part" ? 2 * perHalf : perHalf);
        // A child can have its entire first exchange inside the other's.
        if (name !== "other" && !split.includes(name)) assert(ms > 0);
      }
      if (name === "cast") elapsed = ms;
      else parts += ms;
    }
    if (parallel) {
      const overlap = fieldsOf(totals["proposal-overlap"])["wallMs"];
      if (overlap === 0)
        for (const name of split.slice(0, 2)) assert(Number(fieldsOf(totals[name])["wallMs"]) > 0);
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

function durationMs(value: unknown) {
  assert(typeof value === "number" && Number.isFinite(value) && value >= 0);
  return value;
}

function checkRecovery(report: Record<string, unknown>, refusals: number) {
  const recovery = fieldsOf(report["recovery"]);
  const refused = recovery["refused"];
  assert(typeof refused === "number" && Number.isInteger(refused) && refused >= 0 && refused <= 3);
  const probes = fieldsOf(report["probes"]);
  assert.equal(probes["exactDuplicates"], 2);
  assert.equal(probes["refused409"], 1);
  assert.equal(probes["refused422"], refusals);
  assert.equal(probes["busy503"], 3 + refused);
  assert.equal(fieldsOf(report["activeLimit"])["disconnected"], 8);
  for (const key of ["retryMs", "headMs", "elapsedMs"]) durationMs(recovery[key]);
}

function checkMixed(report: Record<string, unknown>, result: Record<string, unknown>) {
  const wave = fieldsOf(result["mixedWave"]);
  assert.equal(Object.keys(result).length, 4);
  assert.equal(Object.keys(wave).length, 20);
  assert.equal(wave["reservedBytes"], 32 * 1024 * 1024);
  assert.equal(wave["heldUploads"], 0);
  assert.equal(wave["completedBodies"], 8);
  assert.equal(wave["accepted200"], 1);
  assert.equal(wave["refused422"], 7);
  assert.equal(wave["busy503"], 2);
  assert.equal(wave["remainingChildren"], 0);
  for (const key of ["peakChildren", "peakTreeBytes", "processSamples"]) {
    const n = wave[key];
    assert(typeof n === "number" && Number.isSafeInteger(n) && n > 0);
  }
  const elapsed = durationMs(wave["elapsedMs"]);
  assert(elapsed > 0 && durationMs(wave["validMs"]) <= elapsed);
  for (const key of ["byteBusyMs", "headBusyMs", "headMs", "cleanupCheckMs"]) durationMs(wave[key]);
  const ordinary = fieldsOf(wave["ordinary"]);
  assert.equal(Object.keys(ordinary).length, 3);
  const before = durationMs(ordinary["elapsedMs"]);
  for (const [raw, limit] of [
    [wave["rejected"], elapsed],
    [ordinary["cast"], before],
    [ordinary["head"], before],
  ] as const) {
    const times = fieldsOf(raw);
    assert.equal(Object.keys(times).length, 4);
    assert.equal(times["completed"], 7);
    assert(
      durationMs(times["p50Ms"]) <= durationMs(times["p95Ms"]) &&
        durationMs(times["maxMs"]) <= limit,
    );
    assert.equal(times["p95Ms"], times["maxMs"]);
  }
  checkedPreparations(wave["preparations"], 8);
  checkedStorage(report["admissionSignerStorage"], 8);
  checkRecovery(report, 2);
  const group = fieldsOf(wave["pollCgroup"]);
  assert.equal(Object.keys(group).length, 8);
  assert(typeof group["cpuUsec"] === "number" && group["cpuUsec"] > 0);
  return group;
}

function checkUploads(report: Record<string, unknown>, peak: number) {
  assert(!("byteLimit" in report));
  const uploads = fieldsOf(report["concurrentUploads"]);
  assert.equal(Object.keys(uploads).length, 7);
  assert.equal(uploads["streams"], 2);
  assert.equal(uploads["rejected"], 2);
  const bytes = uploads["wireBytes"];
  const cap = 32 * 1024 * 1024;
  assert(
    typeof bytes === "number" &&
      Number.isInteger(bytes) &&
      bytes % 2 === 0 &&
      bytes >= cap - 6 &&
      bytes <= cap,
  );
  checkRecovery(report, 3);
  for (const key of ["busyMs", "headMs", "refusalMs"]) durationMs(uploads[key]);
  const group = fieldsOf(uploads["pollCgroup"]);
  const before = group["beforePeakBytes"],
    after = group["afterPeakBytes"];
  assert(typeof before === "number" && Number.isSafeInteger(before) && before > 0);
  assert(
    typeof after === "number" && Number.isSafeInteger(after) && after >= before && after <= peak,
  );
  assert.equal(Object.keys(group).length, 10);
  return group;
}

// The supervisor admits one outstanding reservation. Non-overlapping journal
// intervals must fit inside the corresponding driver phase, allowing rounding.
function checkSlots(raw: unknown, expected: number, budget: number, signer: string) {
  const row = fieldsOf(raw);
  assert.equal(Object.keys(row).length, 8);
  assert.equal(row["count"], expected);
  function ms(name: string) {
    const n = row[name];
    assert(typeof n === "number" && Number.isFinite(n) && n >= 0, name);
    return n;
  }
  const total = ms("totalMs");
  const first = ms("reserveToWinnerMs");
  const last = ms("winnerToAckMs");
  const components = fieldsOf(row["beforeWinnerMs"]);
  const labels = [
    signer,
    "prepare-checkpoint",
    "intake",
    "verify-checkpoint-part",
    "witness",
    "finish-checkpoint",
    "recording-stream-confirm",
    "other",
  ];
  assert.equal(Object.keys(components).length, labels.length);
  let sum = 0;
  for (const label of labels) {
    const value = components[label];
    assert(typeof value === "number" && Number.isFinite(value) && value >= 0, label);
    if (!expected) assert.equal(value, 0);
    else if (label !== "other") assert(value > 0, label);
    sum += value;
  }
  assert(Math.abs(sum - first) <= (labels.length + 1) * 0.005 + 1e-8);
  assert(total <= budget + 0.011 && Math.abs(total - first - last) <= 0.011);
  if (!expected) {
    assert(total === 0 && first === 0 && last === 0);
    for (const name of ["p50Ms", "p95Ms", "maxMs"]) assert.equal(row[name], null);
    return;
  }
  const median = ms("p50Ms"),
    tail = ms("p95Ms"),
    max = ms("maxMs");
  assert(0 < median && median <= tail && tail <= max && max <= total);
  assert(total <= max * expected + (expected + 1) * 0.005 + 1e-8);
  if (expected < 20) assert.equal(tail, max);
}

// Setup and direct verification are subintervals of each receipt pass.
// Each duration, including the enclosing timer, rounds independently.
function checkReceiptTimes(raw: unknown, expected: number, limit: number) {
  const row = fieldsOf(raw);
  assert.equal(Object.keys(row).length, 3);
  assert.equal(row["count"], expected);
  const setup = row["setupMs"];
  const verify = row["verifyMs"];
  assert(typeof setup === "number" && Number.isFinite(setup));
  assert(typeof verify === "number" && Number.isFinite(verify));
  if (expected) assert(setup > 0 && verify > 0 && setup + verify <= limit + 0.011);
  else assert(setup === 0 && verify === 0);
  return setup;
}

// Take the cadence from the requested workload. A conflict, a missed slot
// and a late completion are different outcomes. Only the serial pass retries.
function checkArrivals(result: Record<string, unknown>, raw: unknown, intervalMs: 2000 | 4000) {
  const windowMs = 24 * intervalMs;
  const schedule = fieldsOf(result["arrivals"]);
  function metric(name: string) {
    const n = schedule[name];
    assert(typeof n === "number" && Number.isFinite(n) && n >= 0, name);
    return n;
  }
  function count(name: string) {
    const n = metric(name);
    assert(Number.isInteger(n) && n <= 24, name);
    return n;
  }
  assert.equal(Object.keys(schedule).length, 25);
  assert.equal(count("offered"), 24);
  assert.equal(metric("intervalMs"), intervalMs);
  assert.equal(metric("offeredPerSecond"), 1000 / intervalMs);
  assert.equal(metric("windowMs"), windowMs);
  const limit = count("limit");
  assert.equal(limit, 3);
  const sent = count("sent");
  const accepted = count("completed");
  const peak = count("peakInFlight");
  assert(peak > 0 && peak <= Math.min(limit, sent));
  if (count("skippedFull")) assert.equal(peak, limit);
  assert(metric("maxDispatchLagMs") <= intervalMs);
  assert.equal(sent + count("skippedLate") + count("skippedFull"), 24);
  assert.equal(count("conflicts409"), count("pending409") + count("stale409"));
  assert.equal(accepted + count("conflicts409") + count("busy503"), sent);
  // Every late winner was still in flight at the deadline.
  const late = accepted - count("completedInWindow");
  assert(accepted > 0 && late >= 0 && late <= peak);
  const serial = count("serialCasts");
  assert.equal(accepted + serial, 24);
  const slots = fieldsOf(raw);
  assert.equal(
    Object.keys(slots).length,
    2 + Number("memory" in slots) + Number("proposalChild" in slots),
  );
  const components = fieldsOf(fieldsOf(slots["scheduled"])["beforeWinnerMs"]);
  const signer =
    "proposal-stream-finish" in components ? "proposal-stream-finish" : "propose-recording";
  checkSlots(slots["scheduled"], accepted, windowMs + metric("drainMs"), signer);
  checkSlots(slots["serial"], serial, metric("serialMs"), signer);
  const accounted = windowMs + metric("drainMs") + metric("receiptCheckMs") + metric("serialMs");
  const elapsed = result["elapsedMs"];
  // The three phase durations and the total round independently to hundredths.
  assert(typeof elapsed === "number" && Number.isFinite(elapsed));
  assert(Math.abs(elapsed - accounted) <= 4 * 0.005 + 1e-8);
  const checks = metric("serialReceiptCheckMs");
  const wasm = fieldsOf(schedule["receiptWasm"]);
  assert.equal(Object.keys(wasm).length, 3);
  const setup = checkReceiptTimes(wasm["scheduled"], accepted, metric("receiptCheckMs"));
  checkReceiptTimes(wasm["serial"], serial, checks);
  const first = wasm["firstSetupMs"];
  assert(typeof first === "number" && first > 0 && first <= setup);
  if (accepted === 1) assert.equal(first, setup);
  const replay = metric("finalReplayMs");
  assert(serial === 0 ? checks === 0 : checks > 0);
  assert(metric("receiptCheckMs") > 0 && replay > 0);
  const verified = elapsed + metric("postBatchSampleMs") + checks + replay;
  assert(Math.abs(metric("endToEndMs") - verified) <= 5 * 0.005 + 1e-8);
}

export function checkPollLoad(
  raw: unknown,
  backend: string,
  workload: string,
  requireSlotMemory = false,
): void {
  assert.match(backend, /^(sqlite|postgres)$/);
  assert.match(workload, /^(?:(8|16)(-(race|profile|uploads))?|8-mixed|24-arrivals(?:-2s)?)$/);
  const [count, mode] = workload.split("-");
  if (requireSlotMemory) assert.equal(mode, "arrivals");
  const report = fieldsOf(raw);
  assert.equal(report["backend"], backend);
  // Historical reports predate stopped signer file accounting.
  if ("admissionSignerStorage" in report)
    checkedStorage(report["admissionSignerStorage"], Number(count));
  const result = fieldsOf(report["newBallots"]);
  if (mode !== "mixed") assert(!("mixedWave" in result));
  assert.equal(result["accepted"], Number(count));
  assert.equal(result["verifiedReceipts"], Number(count));
  if (mode === "race") assert.equal(fieldsOf(result["race"])["width"], 3);
  else assert.equal(result["race"], undefined);
  if (mode === "arrivals")
    checkArrivals(result, report["pendingSlots"], workload === "24-arrivals-2s" ? 2000 : 4000);
  else assert(!("arrivals" in result) && !("pendingSlots" in report));
  if (mode === "profile") checkProfile(report["admissionProfile"], Number(count));
  else assert(!("admissionProfile" in report));
  if (mode === "profile" || mode === "uploads" || mode === "mixed")
    checkSupervisorMemory(report["supervisorMaxRssBytes"]);
  else assert(!("supervisorMaxRssBytes" in report));
  if (mode !== "uploads") assert(!("concurrentUploads" in report));
  const lifetime = fieldsOf(report["pollCgroupBeforeShutdown"]);
  const timed = fieldsOf(result["pollCgroup"]);
  const peak = lifetime["peakMemoryBytes"];
  assert(typeof peak === "number" && Number.isSafeInteger(peak) && peak > 0);
  if (mode === "arrivals") {
    const slots = fieldsOf(report["pendingSlots"]);
    if (requireSlotMemory || "memory" in slots) checkSlotMemory(slots["memory"], peak);
    if (requireSlotMemory || "proposalChild" in slots) {
      assert(
        typeof report["measurementRevision"] === "string" &&
          /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(report["measurementRevision"]),
      );
      checkChildReport(slots["proposalChild"], Number(fieldsOf(slots["scheduled"])["count"]));
    }
  }
  const extra =
    mode === "uploads"
      ? checkUploads(report, peak)
      : mode === "mixed"
        ? checkMixed(report, result)
        : undefined;
  if (mode === "mixed") {
    assert(peak <= 2 * 1024 ** 3);
    for (const key of ["memoryMaxEvents", "oomEvents", "oomKills", "taskMaxEvents"])
      assert.equal(lifetime[key], 0);
  }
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
    if (extra) {
      // The ordinary admissions and the extra wave have disjoint intervals.
      const probe = extra[key];
      assert(
        typeof probe === "number" &&
          Number.isSafeInteger(probe) &&
          probe >= 0 &&
          probe <= total - delta,
        key,
      );
    }
  }
}

// Both arms run in distinct validated quota groups on the same runner.
// Fresh synthetic elections vary in their keys. Check the encoded workload
// shape, both receipt/slot populations, and the executable and host identity.
export function checkArrivalPair(serial: unknown, parallel: unknown, backend: string): void {
  function arm(raw: unknown, mode: string) {
    checkPollLoad(raw, backend, "24-arrivals-2s", true);
    const report = fieldsOf(raw);
    const slots = fieldsOf(report["pendingSlots"]);
    assert.equal(fieldsOf(slots["proposalChild"])["mode"], mode);
    const host = fieldsOf(report["host"]);
    assert.equal(host["os"], "linux");
    for (const key of ["node", "arch", "release"])
      assert(typeof host[key] === "string" && host[key].length);
    assert(
      typeof host["parallelism"] === "number" &&
        Number.isSafeInteger(host["parallelism"]) &&
        host["parallelism"] > 0,
    );
    const binary = report["binarySha256"];
    assert(typeof binary === "string" && /^[0-9a-f]{64}$/.test(binary));
    const opening = report["openingBytes"],
      committed = report["committedBytes"];
    assert(typeof opening === "number" && Number.isSafeInteger(opening) && opening > 0);
    assert(typeof committed === "number" && Number.isSafeInteger(committed) && committed > opening);
    if (backend === "postgres") assert(typeof fieldsOf(report["postgres"])["version"] === "string");
    checkedStorage(report["admissionSignerStorage"], 24);
    return {
      host,
      binary,
      revision: report["measurementRevision"],
      opening,
      committed,
      postgres: backend === "postgres" && fieldsOf(report["postgres"])["version"],
    };
  }
  assert.deepEqual(arm(serial, "serial"), arm(parallel, "parallel"), "Incompatible arrival runs");
}

function reportFile(i: number) {
  return parse(readFileSync(item(process.argv, i), "utf8"));
}

if (import.meta.main) {
  try {
    const backend = item(process.argv, 2),
      workload = item(process.argv, 3);
    if (workload === "24-arrivals-pair") {
      assert.equal(process.argv.length, 6);

      checkArrivalPair(reportFile(4), reportFile(5), backend);
    } else {
      const flags = process.argv.slice(4);
      assert(!flags.length || (flags.length === 1 && flags[0] === "--require-slot-memory"));
      checkPollLoad(parse(readFileSync(0, "utf8")), backend, workload, flags.length > 0);
    }
  } catch {
    // A parser or assertion diagnostic could quote the rejected input.
    console.error("Invalid poll measurement");
    process.exitCode = 1;
  }
}
