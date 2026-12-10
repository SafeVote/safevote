// How long the two codecs take to read about one mebibyte of rows and to write
// them again. This is a measurement and no test: it prints what it found, and
// fails only if a codec does not give back the bytes it read. Run `make build`
// first, then `node tests/cbor/speed.ts`.
//
// The rows are the synthetic ones of rows.ts, once with keys and signatures the
// size of a classical scheme and once with the size of a hybrid of a classical
// and a lattice scheme. Lean reads them twice: as items, which is what
// TypeScript does, and as typed rows through the example codecs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { decodeFrom, encode, type Limits, type Value } from "../reference/cbor.ts";
import { rngFor } from "../fuzz/prng.ts";
import { executable } from "./lines.ts";
import { record } from "./rows.ts";

const limits: Limits = { depth: 16, size: 65536 };
const runs = 21;
const median = (times: number[]): number =>
  times.toSorted((a, b) => a - b)[times.length >> 1] ?? Number.NaN;

/** Median milliseconds to read every row of the stream and to write every row again. */
function typescript(stream: Uint8Array): [read: number, write: number] {
  const reads: number[] = [],
    writes: number[] = [];
  // The first runs are thrown away: they are the compiler warming up.
  for (let run = -30; run < runs; run++) {
    const start = performance.now();
    const rows: Value[] = [];
    for (let pos = 0; pos < stream.length;) {
      const found = decodeFrom(limits, stream, pos);
      if (!found.ok) throw Error(found.code);
      rows.push(found.value);
      pos = found.next;
    }
    const middle = performance.now();
    const written: Uint8Array[] = [];
    for (const row of rows) {
      const done = encode(limits, row);
      if (!done.ok) throw Error(done.code);
      written.push(done.bytes);
    }
    const stop = performance.now();
    assert(Buffer.concat(written).equals(stream), "TypeScript wrote other bytes than it read");
    if (run >= 0) {
      reads.push(middle - start);
      writes.push(stop - middle);
    }
  }
  return [median(reads), median(writes)];
}

/** The same from `safevote-diagnostics cbor speed`, which times itself. */
function lean(stream: Uint8Array, entry: "item" | "row"): [read: number, write: number] {
  const done = spawnSync(
    executable,
    ["cbor", "speed", String(limits.depth), String(limits.size), entry, String(runs)],
    { input: stream, encoding: "utf8", maxBuffer: 1 << 24, timeout: 600_000 },
  );
  if (done.error) throw done.error;
  const reads: number[] = [],
    writes: number[] = [];
  for (const line of done.stdout.trim().split("\n")) {
    const found = /^rows \d+ bytes \d+ read-ns (\d+) write-ns (\d+) same true$/.exec(line);
    assert(found, `Lean answered: ${line}`);
    reads.push(Number(found[1]) / 1e6);
    writes.push(Number(found[2]) / 1e6);
  }
  assert.equal(reads.length, runs);
  return [median(reads), median(writes)];
}

for (const heavy of [false, true]) {
  const rows = record(rngFor(1, "cbor-speed", heavy ? 1 : 0), 1 << 20, heavy);
  const stream = Buffer.concat(rows.map((row) => row.encoding));
  const mebibytes = stream.length / (1 << 20);
  console.log(
    `${rows.length} rows in ${stream.length} bytes, keys and signatures of ` +
      `${heavy ? "hybrid" : "classical"} size. Median of ${runs} runs:`,
  );
  for (const [name, [read, write]] of [
    ["Lean, as items", lean(stream, "item")],
    ["Lean, as typed rows", lean(stream, "row")],
    ["TypeScript, as items", typescript(stream)],
  ] as const)
    console.log(
      `  ${name.padEnd(21)} read ${read.toFixed(2).padStart(6)} ms ` +
        `(${(mebibytes / (read / 1000)).toFixed(0).padStart(5)} MiB/s)   ` +
        `write ${write.toFixed(2).padStart(6)} ms ` +
        `(${(mebibytes / (write / 1000)).toFixed(0).padStart(5)} MiB/s)`,
    );
}
