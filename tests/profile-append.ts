// After make poll-cli, supply a matching ordinary and disposable instrumented CLI.
// Each independent proposal and confirmation gets its own warm-up pair and
// four alternating measured pairs. --long uses a fixed 24-voter roll throughout.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fieldsOf, itemsOf, parse } from "./helpers.ts";
import { appendDigest, compareAppend, type AppendCase } from "./measure-append.ts";
import { recordingRequests } from "./measure-recording.ts";
import { reissueRequests } from "./measure-reissue.ts";

function nanos(value: unknown) {
  assert(typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
  return value;
}

const round = (ms: number) => Math.round(ms * 1000) / 1000;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

async function profile(
  files: string[],
  operation: "recording" | "reissue",
  request: AppendCase,
  step: "propose" | "check",
) {
  const command = `${step}-${operation}` as const;
  const confirm = Number(step === "check");
  const counts = {
    prior: 1,
    timeline: 1,
    extension: confirm,
    ceremony: 1,
    roster: 1,
    index: 1,
    changes: 1,
    scan: 1,
    ballot: Number(operation === "recording"),
    replacement: Number(operation === "reissue"),
    confirm,
    assemble: confirm,
    proposal: 1, // Constructing the checkpoint text runs in both commands.
  };
  const stages = Object.entries(counts).map(([name, calls]) => ({
    name,
    calls,
    inclusive: 0,
    exclusive: 0,
  }));
  const [ordinary, instrumented] = await compareAppend(
    command,
    files,
    step === "check" ? request : { pins: request.pins, ...request.proposal },
    (bytes, warmup) => {
      assert(bytes.length <= 4096);
      const line = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      // One flat object with exactly these labels, including zero-count stages.
      // Count separators too, since JSON.parse accepts duplicate keys.
      assert(/^[^\n\r]+\n$/.test(line) && line.split(":").length === stages.length + 1);
      const result = fieldsOf(parse(line));
      assert.equal(Object.keys(result).length, stages.length);
      for (const stage of stages) {
        const tuple = itemsOf(result[stage.name]);
        assert.equal(tuple.length, 3);
        assert.equal(tuple[0], stage.calls);
        const inclusive = nanos(tuple[1]),
          exclusive = nanos(tuple[2]);
        assert(exclusive <= inclusive && (stage.calls > 0 || inclusive === 0));
        if (warmup) continue;
        stage.inclusive += inclusive;
        stage.exclusive += exclusive;
        assert(Number.isSafeInteger(stage.inclusive) && Number.isSafeInteger(stage.exclusive));
      }
    },
  );
  const pairs = ordinary.length;
  const divisor = pairs * 1e6;
  // Means preserve additivity. Stage times include all calls in one check.
  // Inclusive times overlap. Wall time also includes startup, I/O and exit.
  return {
    command,
    priorBallots: request.ballots - Number(operation === "recording"),
    ballots: request.ballots,
    amendments: request.amendments ?? 0,
    pairs,
    meanPerCheckMs: {
      ordinary: round(mean(ordinary)),
      instrumented: round(mean(instrumented)),
      overhead: round(mean(instrumented) - mean(ordinary)),
    },
    stages: stages.map(({ name, calls, inclusive, exclusive }) => ({
      name,
      calls,
      meanInclusiveMs: round(inclusive / divisor),
      meanExclusiveMs: round(exclusive / divisor),
    })),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const long = args.at(-1) === "--long";
  if (long) args.pop();
  if (args.length !== 2 || args.some((file) => !file || file.startsWith("--"))) {
    console.error("Usage: node tests/profile-append.ts ORDINARY INSTRUMENTED [--long]");
    process.exitCode = 1;
    return;
  }
  const files = args.map((file) => resolve(file));
  const sha256 = files.map(appendDigest);
  const recordingVoters = long ? 24 : 8;
  const recordings = (await recordingRequests(recordingVoters)).filter(
    (r) => r.ballots === 1 || r.ballots >= 8,
  );
  const reissues = await reissueRequests();
  assert.deepEqual(
    recordings.map((r) => r.ballots),
    long ? [1, 8, 16, 24] : [1, 8],
  );
  assert.deepEqual(
    reissues.map((r) => [r.ballots, r.amendments]),
    [
      [0, 0],
      [2, 2],
    ],
  );
  const timings = [];
  for (const operation of ["recording", "reissue"] as const) {
    for (const request of operation === "recording" ? recordings : reissues) {
      timings.push(await profile(files, operation, request, "propose"));
      timings.push(await profile(files, operation, request, "check"));
    }
  }
  assert.deepEqual(files.map(appendDigest), sha256);
  console.log(JSON.stringify({ sha256, recordingVoters, timings }, null, 2));
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    console.error("Append profiling failed. Check setup, replies and stage coverage.");
    process.exitCode = 1;
  }
}
