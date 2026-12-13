// Derive disjoint ranges in workers and join them in original index order.
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import type { Row } from "../../engine/shuffle.ts";
import type { Value } from "../reference/cbor.ts";
import type { VectorJob } from "./vector-worker.ts";

export async function parallelVector(
  job: Extract<VectorJob, { phase: "ballots" }>,
  count: number,
  workers: number,
): Promise<Row<bigint>[]>;
export async function parallelVector(
  job: Extract<VectorJob, { phase: "generators" }>,
  count: number,
  workers: number,
): Promise<bigint[]>;
export async function parallelVector(
  job: VectorJob,
  count: number,
  workers: number,
): Promise<(Row<bigint> | bigint)[]> {
  assert(Number.isSafeInteger(count) && count >= 1);
  assert(Number.isSafeInteger(workers) && workers >= 1 && workers <= 8);
  const active = Math.min(count, workers);
  const pool: Worker[] = [];
  try {
    const results = await Promise.all(
      Array.from({ length: active }, (_, i) => {
        const first = Math.floor((i * count) / active);
        const length = Math.floor(((i + 1) * count) / active) - first;
        const thread = new Worker(new URL("./vector-worker.ts", import.meta.url), {
          workerData: { job, first, length },
        });
        pool.push(thread);
        return new Promise<(Row<bigint> | bigint)[]>((resolve, reject) => {
          thread.once("error", reject);
          thread.once("exit", (code) =>
            reject(new Error(`worker exited before sending its range (${code})`)),
          );
          thread.once("message", (chunk: (Row<bigint> | bigint)[]) => resolve(chunk));
        });
      }),
    );
    return results.flat();
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
}

export function parallelGenerators(context: readonly Value[], count: number): Promise<bigint[]> {
  return parallelVector({ phase: "generators", context }, count, 8);
}
