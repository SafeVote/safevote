// Frozen trial protocol: docs/measurements/curve-review-4d6f5845/README.md.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus, release } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { referenceBallots, type ReferenceBallot } from "../ui/curve-review/ballots.ts";
import { createNativeCurveReview, type NativeCurveReview } from "../ui/curve-review/native.ts";
import {
  createCurveReviewSession,
  type CurveReviewMode,
  type CurveReviewPort,
} from "../ui/curve-review/session.ts";
import { item } from "./helpers.ts";

const conditions = [
  { name: "typical-clean", ballot: "typical", lateEdit: false },
  { name: "typical-edit", ballot: "typical", lateEdit: true },
  { name: "longest-clean", ballot: "longest", lateEdit: false },
  { name: "longest-edit", ballot: "longest", lateEdit: true },
] as const satisfies readonly { name: string; ballot: ReferenceBallot; lateEdit: boolean }[];
type Condition = (typeof conditions)[number];
const orders: readonly (readonly CurveReviewMode[])[] = [
  ["on-review", "on-leave"],
  ["on-leave", "on-review"],
  ["on-review", "on-leave"],
  ["on-leave", "on-review"],
];
const dwellMs = 250;
const rootSeed = createHash("sha256")
  .update("SafeVote CURVE-02 synthetic reference ballot v1")
  .digest();
const marksFor = (width: number, choice: number) =>
  Array.from({ length: width }, (_, col) => Number(col === choice));
const fileDigest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const record = (value: unknown) => console.log(JSON.stringify(value));

async function dwell() {
  const deadline = performance.now() + dwellMs;
  for (let left = deadline - performance.now(); left > 0; left = deadline - performance.now()) {
    await delay(Math.ceil(left));
  }
}

async function trial(host: NativeCurveReview, c: Condition, mode: CurveReviewMode, pair: number) {
  const contests = referenceBallots[c.ballot];
  const submitted: {
    index: number;
    revision: number;
    started: number;
    ended: number;
    size: number;
  }[] = [];
  let aborted = 0;
  const countAbort = () => {
    aborted++;
  };
  const port: CurveReviewPort = {
    async sealAndVerify(request, signal) {
      const started = performance.now();
      signal.addEventListener("abort", countAbort, { once: true });
      try {
        const digest = await host.sealAndVerify(request, signal);
        assert(host.lastSize !== undefined && host.lastSize > 0);
        submitted.push({
          index: request.index,
          revision: request.revision,
          started,
          ended: performance.now(),
          size: host.lastSize,
        });
        return digest;
      } finally {
        signal.removeEventListener("abort", countAbort);
      }
    },
  };
  const session = createCurveReviewSession(contests, mode, port);
  try {
    const journeyStart = performance.now();
    for (const [index, contest] of contests.entries()) {
      session.edit(index, marksFor(contest.width, index % contest.width));
      session.leave(index);
      if (index + 1 < contests.length) await dwell();
    }
    if (c.lateEdit) session.edit(0, marksFor(item(contests, 0).width, 1));
    const started = performance.now();
    const result = await session.review();
    const ended = performance.now();
    assert.equal(result.status, "verified", c.name + " " + mode);
    assert.equal(aborted, 0, "a pending native call aborted and could restart the worker");
    assert.equal(result.selections.length, contests.length);
    const selections = result.selections.map((row, index) => {
      const { id, width, limit } = item(contests, index);
      const edited = c.lateEdit && index === 0;
      assert.equal(row.index, index);
      assert.equal(row.id, id);
      assert.equal(row.width, width);
      assert.equal(row.limit, limit);
      assert.equal(row.revision, edited ? 2 : 1);
      assert.deepEqual(row.marks, marksFor(width, edited ? 1 : index % width));
      assert.equal(row.digest.length, 32);
      const calls = submitted.filter(
        (call) => call.index === index && call.revision === row.revision,
      );
      assert.equal(calls.length, 1, "expected one verified computation for this contest revision");
      return {
        id,
        revision: row.revision,
        digest: Buffer.from(row.digest).toString("hex"),
        bytes: item(calls, 0).size,
      };
    });
    const before = submitted.filter((call) => call.ended <= started);
    if (mode === "on-review") {
      assert(submitted.every((call) => call.started >= started));
      assert.equal(submitted.length, contests.length);
    } else {
      assert(
        submitted.some((call) => call.started < started),
        "no background sealing began",
      );
    }
    const elapsedMs = ended - started;
    record({
      event: "trial",
      condition: c.name,
      pair,
      mode,
      verdict: result.status,
      elapsedMs,
      journeyToRequestMs: started - journeyStart,
      completedBeforeRequest: before.length,
      currentRevisionsBeforeRequest: before.filter(
        (call) => call.revision === item(selections, call.index).revision,
      ).length,
      completedWorkerCalls: submitted.length,
      selections,
    });
    return { elapsedMs, selections };
  } finally {
    session.dispose();
  }
}

function median(values: number[]) {
  assert.equal(values.length, 4);
  const sorted = values.toSorted((a, b) => a - b);
  return (item(sorted, 1) + item(sorted, 2)) / 2;
}
const {
  values: { worker, condition },
} = parseArgs({
  options: {
    worker: { type: "string", default: ".lake/build/bin/test-curve-review" },
    condition: { type: "string" },
  },
});
const selected = conditions.filter((c) => condition === undefined || c.name === condition);
assert(selected.length && worker, "expected a reference condition name and worker path");
for (const [ballot, count, columns] of [
  ["typical", 28, 75],
  ["longest", 100, 310],
] as const) {
  assert.equal(referenceBallots[ballot].length, count);
  assert.equal(
    referenceBallots[ballot].reduce((n, c) => n + c.width, 0),
    columns,
  );
}
const sources = [
  "ui/curve-review/session.ts",
  "ui/curve-review/native.ts",
  "ui/curve-review/ballots.ts",
  "tests/benchmark_curve_review.ts",
];
record({
  event: "configuration",
  protocol: "safevote-curve-review-v1",
  run: condition ? "development" : "official",
  conditions: selected.map((c) => c.name),
  orders,
  dwellMs,
  seed: rootSeed.toString("hex"),
  leanMode: "seal",
  worker,
  workerSha256: fileDigest(worker),
  node: process.version,
  os: process.platform,
  release: release(),
  arch: process.arch,
  cpu: cpus()[0]?.model,
  revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sources: Object.fromEntries(sources.map((path) => [path, fileDigest(path)])),
});
const host = createNativeCurveReview({ seed: rootSeed, mode: "seal", executable: worker });
try {
  await host.ready;
  for (const c of selected) {
    const timings: Record<CurveReviewMode, number[]> = { "on-leave": [], "on-review": [] };
    for (const [pair, order] of orders.entries()) {
      const first = item(order, 0),
        second = item(order, 1);
      const a = await trial(host, c, first, pair + 1);
      const b = await trial(host, c, second, pair + 1);
      assert.deepEqual(b.selections, a.selections, c.name + " paired canonical parts");
      timings[first].push(a.elapsedMs);
      timings[second].push(b.elapsedMs);
      record({
        event: "pair",
        condition: c.name,
        pair: pair + 1,
        order,
        identicalParts: a.selections.length,
      });
    }
    const onReviewMs = median(timings["on-review"]),
      onLeaveMs = median(timings["on-leave"]);
    const passed = onLeaveMs < onReviewMs;
    record({ event: "median", condition: c.name, onReviewMs, onLeaveMs, passed });
    if (!passed) process.exitCode = 1;
  }
} finally {
  await host.close();
}
