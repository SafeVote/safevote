// Local sv-box-1 exercise. No network, permanent credentials or retained ballots.
// The measured workload is one voter at a time (concurrency 1).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { availableParallelism, cpus, release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { openIntake, type Intake } from "../remote/intake.ts";
import { finish, sample, setup } from "../remote/operations.ts";
import { auditRecord } from "../remote/evidence.ts";
import { B, W, read, type Envelope, type Receipt } from "../remote/shared.ts";

const { values } = parseArgs({
  options: {
    voters: { type: "string", default: "4" },
    replacements: { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(
    "node scripts/benchmark.ts [--voters N] [--replacements K]\n" +
      "Default: 4 synthetic voters. The first K each submit a second ballot. K defaults to half of N, rounded up.",
  );
  process.exit(0);
}
function count(raw: string, name: string, min: number, max: number): number {
  const n = Number(raw);
  if (!/^(0|[1-9][0-9]*)$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max)
    throw new Error(`--${name} must be an integer between ${min} and ${max}`);
  return n;
}
const voters = count(values.voters, "voters", 1, 0xffffffff);
const replacements = count(
  values.replacements ?? String(Math.ceil(voters / 2)),
  "replacements",
  0,
  Math.min(voters, 0xffffffff - voters),
);
const admissions = voters + replacements;
const widths = sample.contests.map(([, names]) => names.length + 1); // include the explicit blank
const marks = (i: number, revision: number): number[] =>
  widths.map((width, j) => (i + j + revision - 1) % width);

// The expected count comes from the deterministic workload, independently of the record and both verifiers.
function expectedTotals(): number[] {
  const totals = widths.map((width) => Array<number>(width).fill(0));
  for (let i = 0; i < voters; i++)
    for (const [j, choice] of marks(i, i < replacements ? 2 : 1).entries()) {
      const contest = totals[j];
      if (contest) contest[choice] = (contest[choice] ?? 0) + 1;
    }
  return totals.flat();
}

const round = (x: number): number => Number(x.toFixed(3));
type Distribution = Record<"n" | "sum" | "min" | "p50" | "p95" | "p99" | "max", number>;
function distribution(samples: number[]): Distribution {
  const sorted = samples.toSorted((a, b) => a - b);
  const at = (i: number): number => {
    const value = sorted[i];
    assert.ok(value !== undefined, "no samples were measured");
    return round(value);
  };
  const rank = (q: number): number => at(Math.ceil(q * sorted.length) - 1);
  return {
    n: sorted.length,
    sum: round(samples.reduce((sum, x) => sum + x, 0)),
    min: at(0),
    p50: rank(0.5),
    p95: rank(0.95),
    p99: rank(0.99),
    max: rank(1),
  };
}

async function measure<T>(work: () => T | Promise<T>, samples?: number[]): Promise<[T, number]> {
  const start = performance.now();
  const value = await work();
  const ms = performance.now() - start;
  samples?.push(ms);
  return [value, round(ms)];
}

async function environment(): Promise<Record<string, string | number | undefined>> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(
    new URL("../.lake/build/bin/safevote", import.meta.url),
  )) {
    const bytes: unknown = chunk;
    assert.ok(Buffer.isBuffer(bytes));
    hash.update(bytes);
  }
  return {
    platform: process.platform,
    osRelease: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model,
    parallelism: availableParallelism(),
    totalMemoryBytes: totalmem(),
    node: process.version,
    sqlite: process.versions["sqlite"],
    leanToolchain: readFileSync(new URL("../lean-toolchain", import.meta.url), "utf8").trim(),
    verifierSha256: hash.digest("hex"),
  };
}

type Batch = {
  first: Receipt;
  packetBytes: number;
  timings: Record<"unlock" | "prepare" | "sign" | "accept", Distribution> &
    Record<"intakeBatch" | "checkReceipts", number>;
  batchAdmissionsPerSecond: number;
};

async function exercise(db: Intake): Promise<Batch> {
  const unlock: number[] = [],
    prepare: number[] = [],
    sign: number[] = [],
    accept: number[] = [];
  const packets: Envelope[] = [],
    tickets: Receipt[] = [];
  const keys = new Set<string>();
  let packetBytes = 0;
  for (let n = 0; n < admissions; n++) {
    const i = n % voters,
      revision = n < voters ? 1 : 2;
    const path = join(dir, "voters", String(i + 1));
    const [key] = await measure(
      () => B.unlock(read(path + ".json"), readFileSync(path + ".pass", "utf8").trim()),
      unlock,
    );
    if (revision === 1) {
      assert.ok(!keys.has(key.voter), "credential reused for a different voter");
      keys.add(key.voter);
    } else assert.equal(key.voter, packets[i]?.[0][0]);
    const selections = marks(i, revision);
    const [draft] = await measure(() => B.prepare(db.e, key.voter, revision, selections), prepare);
    const [packet] = await measure(() => B.authorize(db.e, key, draft.body), sign);
    packets.push(packet);
    packetBytes += Buffer.byteLength(JSON.stringify(packet));
  }
  assert.equal(keys.size, voters);

  // Only fresh packets enter the timed batch. Retries would take the cached receipt path.
  const batchStart = performance.now();
  for (const packet of packets) {
    const start = performance.now();
    const ticket = await db.accept(packet);
    accept.push(performance.now() - start);
    tickets.push(ticket);
  }
  const batchMs = performance.now() - batchStart;
  const [, checkReceiptsMs] = await measure(async () => {
    for (const [i, ticket] of tickets.entries()) {
      assert.equal(ticket[1], String(i));
      const id = W.hex(await B.tracker(db.e, packets[i]?.[0]));
      await B.receipt(db.e, ticket, id);
    }
  });
  const [first] = tickets;
  assert.ok(first, "no ballot was admitted");
  return {
    first,
    packetBytes,
    timings: {
      unlock: distribution(unlock),
      prepare: distribution(prepare),
      sign: distribution(sign),
      accept: distribution(accept),
      intakeBatch: round(batchMs),
      checkReceipts: checkReceiptsMs,
    },
    batchAdmissionsPerSecond: round((1000 * tickets.length) / batchMs),
  };
}

const host = await environment();
const tmp = mkdtempSync(join(tmpdir(), "safevote-benchmark-"));
const dir = join(tmp, "election");
try {
  const [{ pin, stop }, setupMs] = await measure(() =>
    setup(dir, {
      manifest: sample,
      participants: voters,
      start: 1700000000,
      seconds: 600,
    }),
  );
  // The election clock gates admission and close. Wall times always use the monotonic performance clock.
  const [db, openMs] = await measure(() => openIntake(join(dir, "intake"), () => stop - 1));
  const batch = await exercise(db).finally(() => db.close());
  const [finished, finishMs] = await measure(() => finish(dir, () => stop));
  const record = join(dir, "public", "result.ndjson");
  const [{ result: lean }, leanMs] = await measure(() => auditRecord(pin, record, batch.first));
  const [streamed, streamMs] = await measure(async () => {
    const input = createReadStream(record, { encoding: "utf8" });
    try {
      return await SafeVoteCount.recount(pin, SafeVoteCount.lines(input), batch.first);
    } finally {
      input.destroy();
    }
  });
  assert.deepEqual(lean, streamed, "file and stream recounts disagree");
  assert.deepEqual(finished, { ...lean, receipt: "not-requested" }, "finish and replay disagree");
  assert.equal(lean.check, "verified-recount");
  assert.equal(lean.electionPin, pin);
  assert.equal(lean.turnout, voters);
  assert.equal(lean.admissions, admissions);
  assert.equal(lean.receipt, replacements ? "superseded" : "counted");
  assert.deepEqual(lean.totals, expectedTotals(), "incorrect effective selections");
  console.log(
    JSON.stringify(
      {
        schema: "safevote-local-benchmark-1",
        environment: host,
        workload: {
          profile: "sv-box-1",
          voters,
          replacements,
          admissions,
          contestWidths: widths,
          concurrency: 1,
        },
        milliseconds: {
          setup: setupMs,
          open: openMs,
          ...batch.timings,
          finish: finishMs,
          leanRecount: leanMs,
          nativeStreamRecount: streamMs,
        },
        batchAdmissionsPerSecond: batch.batchAdmissionsPerSecond,
        bytes: { signedPackets: batch.packetBytes, publicRecord: statSync(record).size },
        verified: { turnout: lean.turnout, firstReceipt: lean.receipt, totals: lean.totals },
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
