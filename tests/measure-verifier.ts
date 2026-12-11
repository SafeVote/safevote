// Developer measurement only. Never accept a path, voter packet or arbitrary
// executable. Each invocation verifies one of two signed public SVT1 records.
import { execFile } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { availableParallelism, release } from "node:os";
import { item } from "./helpers.ts";
import { tallyFixture } from "./tally-fixture.ts";

const cli = ".lake/build/bin/safevote";
const binaryDigest = () => hash("sha256", readFileSync(cli));
const mac = process.platform === "darwin";
const fixture = tallyFixture();
const packets = [fixture.valid, fixture.wrongTotal];
// Exact LF-terminated successful verify-tally report for this fixture.
// test_tally.ts separately checks the roots, group, counted ballots and totals.
const validReport = "0f28706eeb2824735237a2991bd7b7864212c28291f4bdadff7d36a9f1d3c773";

interface Sample {
  latencyMs: number;
  cpuMs: number;
  peakBytes: number;
}

function usage(output: string) {
  // Darwin time -l reports bytes. GNU time %M reports KiB.
  const fields = mac
    ? /^\s*[\d.]+ real\s+([\d.]+) user\s+([\d.]+) sys\s+(\d+)\s+maximum resident set size/m.exec(
        output,
      )
    : /^([\d.]+) ([\d.]+) (\d+)$/m.exec(output);
  if (!fields) return undefined;
  const cpuMs = Math.round(1000 * (Number(fields[1]) + Number(fields[2])));
  const peakBytes = Number(fields[3]) * (mac ? 1 : 1024);
  if (!Number.isSafeInteger(cpuMs) || !Number.isSafeInteger(peakBytes)) return undefined;
  return { cpuMs, peakBytes };
}

function measure(index: number): Promise<Sample> {
  const flags = mac ? ["-l"] : ["-q", "-f", "%U %S %M"];
  const command = [cli, "verify-tally", "test", fixture.pin, fixture.election];
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = execFile(
      "/usr/bin/time",
      [...flags, ...command],
      {
        env: { ...process.env, LC_ALL: "C" },
        maxBuffer: 4096,
      },
      (error, stdout, stderr) => {
        const latencyMs = performance.now() - start;
        const resources = usage(stderr);
        if (!resources)
          return reject(
            Error("Expected BSD time -l on macOS or GNU time on Linux at /usr/bin/time"),
          );
        const expected =
          index === 0
            ? !error && hash("sha256", stdout) === validReport
            : error?.code === 1 && stdout === "refuse tally.combine\n";
        if (!expected) return reject(Error("Unexpected verifier exit or reply"));
        resolve({ latencyMs, ...resources });
      },
    );
    child.stdin?.once("error", () => reject(Error("Could not send fixture")));
    child.stdin?.end(item(packets, index));
  });
}

const round = (n: number) => Math.round(n * 100) / 100;

function summary(index: number, samples: Sample[]) {
  const packet = item(packets, index);
  const sorted = samples.map((s) => s.latencyMs).toSorted((a, b) => a - b);
  const rank = (p: number) => round(item(sorted, Math.ceil(p * sorted.length) - 1));
  return {
    bytes: packet.length,
    sha256: hash("sha256", packet),
    completed: samples.length,
    latencyMs: { min: round(item(sorted, 0)), p50: rank(0.5), p95: rank(0.95), max: rank(1) },
    cpuMs: samples.reduce((sum, s) => sum + s.cpuMs, 0),
    maxVerifierRssBytes: Math.max(...samples.map((s) => s.peakBytes)) || null,
  };
}

async function main() {
  const [width = "2", count = "6", ...extra] = process.argv.slice(2);
  const concurrency = Number(width),
    perCase = Number(count);
  if (
    extra.length ||
    !/^[1-8]$/.test(width) ||
    !/^([1-9][0-9]?|100)$/.test(count) ||
    concurrency > 2 * perCase
  )
    throw Error(
      "Usage: node tests/measure-verifier.ts [concurrency 1..8] [samples per case 1..100], at least one request per worker",
    );
  if (!mac && process.platform !== "linux") throw Error("Use macOS or Linux");
  const binarySha256 = binaryDigest();
  // Warm the filesystem cache and check both exact outcomes before timing.
  await measure(0);
  await measure(1);
  const runs: Sample[][] = [[], []];
  let next = 0;
  async function worker() {
    while (next < 2 * perCase) {
      const index = next++ % 2;
      item(runs, index).push(await measure(index));
    }
  }
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = performance.now() - started;
  if (binaryDigest() !== binarySha256) throw Error("Verifier changed during measurement");
  const accepted = summary(0, item(runs, 0)),
    rejected = summary(1, item(runs, 1));
  const completed = accepted.completed + rejected.completed;
  console.log(
    JSON.stringify(
      {
        command: "verify-tally test",
        binarySha256,
        host: {
          os: process.platform,
          arch: process.arch,
          release: release(),
          node: process.version,
          parallelism: availableParallelism(),
        },
        concurrency,
        completed,
        elapsedMs: round(elapsed),
        completedPerSecond: round((completed * 1000) / elapsed),
        accepted,
        rejected: { reason: "tally.combine", ...rejected },
      },
      null,
      2,
    ),
  );
}

await main();
