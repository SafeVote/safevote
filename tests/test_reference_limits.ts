// Retain the native historical reader’s large-roll and boundary cases.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { B } from "../remote/shared.ts";
import { buildStreamedRoll, poolKey, poolOf, poolSize } from "./fuzz/corpus.ts";
import { item, parse, recordRowsOf } from "./helpers.ts";

interface Trial {
  pin: string;
  prefix: boolean;
  tail: string;
  error: string | null;
}

const seed = 42;
const pool = poolOf(Array.from({ length: poolSize }, (_, i) => poolKey(seed, i)));
const { pin, rows, summary } = await buildStreamedRoll(seed, pool);
const firstCast = rows.findIndex((row) => row.startsWith('["cast",'));
assert.equal(firstCast, 2049);
assert.equal(summary.admissions, 3);
assert.equal(summary.turnout, 2);
const prefix = rows.slice(0, firstCast - 1).join("\n") + "\n";
assert(Buffer.byteLength(prefix) > 1048576);
const last = item(rows, firstCast - 1) + "\n";
const cast = item(rows, firstCast) + "\n";
const remainder = rows.slice(firstCast).join("\n") + "\n";
// A fresh, sorted, modulus-shaped key rules out a duplicate or an ordering error.
const extra = JSON.stringify(["key", "ff".repeat(256)]) + "\n";
assert(last < extra);
const trials: Trial[] = [
  { pin, prefix: true, tail: last + remainder, error: null },
  { pin, prefix: true, tail: "", error: "incomplete-roll" },
  { pin, prefix: true, tail: cast, error: "invalid-record-size" },
  { pin, prefix: true, tail: extra, error: "roll-mismatch" },
  { pin, prefix: true, tail: last + extra, error: "invalid-roll" },
  { pin, prefix: true, tail: last + remainder + cast, error: "unexpected-row" },
];
// Re-pin each header so the size check is actually reached. The largest
// representable declaration must wait for keys, without reserving the roll.
const header = item(recordRowsOf(item(rows, 0) + "\n"), 0);
assert(header[0] === "sv-box-1");
for (const [eligible, error] of [
  ["0", "invalid-election-bounds"],
  ["4294967295", "incomplete-roll"],
  ["4294967296", "range-limit"],
] as const) {
  const config = structuredClone(header[1]);
  config[5] = eligible;
  trials.push({
    pin: await B.pinFor(config),
    prefix: false,
    tail: JSON.stringify(["sv-box-1", config]) + "\n",
    error,
  });
}
for (const trial of trials) {
  const native = runPublicVerifier(
    ".lake/build/bin/safevote-reference",
    ["recount", trial.pin],
    Buffer.from((trial.prefix ? prefix : "") + trial.tail),
    1 << 20,
  );
  if (native.error) throw native.error;
  assert.equal(native.status, trial.error === null ? 0 : 1, native.stderr.toString());
  const reply = native.stdout.toString();
  assert.deepEqual(
    parse(reply),
    trial.error === null
      ? {
          ok: true,
          version: 1,
          result: { ...summary, check: "verified-recount", receipt: "not-requested" },
        }
      : { ok: false, version: 1, error: trial.error },
  );
}
console.log("Native reference roll and eight boundary cases passed.");
