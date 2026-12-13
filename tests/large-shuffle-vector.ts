// Public deterministic TW oracle. The 955-row mode preserves the original fixture.
// node tests/large-shuffle-vector.ts [--rows 955|50000] [--workers 1|8] [output-directory]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import type { Row } from "../engine/shuffle.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, pow } from "./reference/group.ts";
import { treeHash } from "./reference/log.ts";
import { bigEndian } from "./sig/harness.ts";
import { arrayHeader, shuffleVector } from "./shuffle-transcript-vector.ts";
import { ballotAt, type VectorJob } from "./shuffle/vector-worker.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { rows: { type: "string", default: "955" }, workers: { type: "string" } },
});
assert(positionals.length <= 1 && (values.rows === "955" || values.rows === "50000"));
const rows = Number(values.rows);
const workers = Number(values.workers ?? (rows === 955 ? 1 : 8));
assert(workers === 1 || workers === 8, "expected 1 or 8 workers");
const directory =
  positionals[0] ?? (rows === 955 ? "build/paired/large-shuffle" : "build/paired/county-shuffle");
mkdirSync(directory, { recursive: true });
const sha = (value: Uint8Array) => createHash("sha256").update(value).digest();
const point = (n: bigint) => bigEndian(n, 512);
const context = {
  code: Buffer.alloc(32, 1),
  canvassRoot: Buffer.alloc(32, 2),
  unit: Buffer.alloc(32, 3),
  stage: 0n,
  mixer: 1n,
  input: Buffer.alloc(32, 4),
};

async function parallel(
  job: Extract<VectorJob, { phase: "ballots" }>,
  count: number,
): Promise<Row<bigint>[]>;
async function parallel(
  job: Extract<VectorJob, { phase: "generators" }>,
  count: number,
): Promise<bigint[]>;
async function parallel(job: VectorJob, count: number): Promise<(Row<bigint> | bigint)[]> {
  const pool: Worker[] = [];
  try {
    const results = await Promise.all(
      Array.from({ length: workers }, (_, i) => {
        const first = Math.floor((i * count) / workers);
        const length = Math.floor(((i + 1) * count) / workers) - first;
        const thread = new Worker(new URL("./shuffle/vector-worker.ts", import.meta.url), {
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
let start = performance.now();
const phases: Record<string, number> = {};
function completed(phase: string) {
  const now = performance.now();
  phases[phase] = Math.round(now - start);
  start = now;
  console.error(phase, phases[phase], "ms");
}
const key = pow(G, 19n);
// Alternate legal marks. Each row receives its own public fixture nonce.
const inputs =
  workers === 1
    ? Array.from({ length: rows }, (_, i) => ballotAt(rows, key, i))
    : await parallel({ phase: "ballots", rows, key }, rows);
assert.equal(new Set(inputs.map((row) => row[0]?.[0])).size, rows);
completed("ballots");
const result = await shuffleVector(
  context,
  key,
  inputs,
  [rows + "-row-oracle"],
  completed,
  workers === 1
    ? undefined
    : (scope, count) => parallel({ phase: "generators", context: scope }, count),
);
const { proofBytes } = result;
// Both allowed row counts have a three-byte array header; the width is one.
assert.equal(proofBytes.length, 1098 * rows + 184);
assert.equal(
  sha(proofBytes).toString("hex"),
  rows === 955
    ? "6d07920c7da3fd6182744d8ec4d441a3890092ea9bed84b388752581ffc4609d"
    : "3eb78aab797fa824b212be803fcde74718df2ca7ab9457275a0b806a94fca647",
);
const size = 1 << 20;
const chunks = Array.from({ length: Math.ceil(proofBytes.length / size) }, (_, i) =>
  proofBytes.subarray(size * i, size * (i + 1)),
);
const hashes: Record<string, string> = {};
function write(name: string, bytes: Uint8Array) {
  writeFileSync(join(directory, name), bytes);
  hashes[name] = sha(bytes).toString("hex");
}
// Matrices and bases are CBOR arrays with a known length. Write one complete
// row or point at a time, without retaining 50,000 extra encoded rows.
function writeArray<T>(name: string, items: readonly T[], itemValue: (item: T) => Value) {
  const fd = openSync(join(directory, name), "w");
  const digest = createHash("sha256");
  const append = (b: Uint8Array) => {
    writeFileSync(fd, b);
    digest.update(b);
  };
  try {
    append(arrayHeader(items.length));
    for (const item of items) {
      const encoded = encode({ size: 1 << 20, depth: 8 }, itemValue(item));
      assert(encoded.ok);
      append(encoded.bytes);
    }
  } finally {
    closeSync(fd);
  }
  hashes[name] = digest.digest("hex");
}
write("code.bin", context.code);
write("root.bin", context.canvassRoot);
write("unit.bin", context.unit);
write("input.bin", context.input);
write("key.bin", point(key));
const rowValue = (row: Row<bigint>) => row.map((pair) => pair.map(point));
writeArray("before.cbor", inputs, rowValue);
writeArray("after.cbor", result.outputs, rowValue);
writeArray("bases.cbor", result.bases, point);
write("proof.cbor", proofBytes);
write("proof-root.bin", treeHash(chunks));
writeFileSync(
  join(directory, "manifest.json"),
  JSON.stringify({ rows, width: 1, proofBytes: proofBytes.length, hashes }, null, 2) + "\n",
);
completed("write");
console.log(
  JSON.stringify({
    rows,
    workers,
    width: 1,
    proofBytes: proofBytes.length,
    phases,
    node: process.version,
    peakKiB: process.resourceUsage().maxRSS,
  }),
);
