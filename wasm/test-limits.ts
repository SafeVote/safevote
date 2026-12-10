// Whole-election cases for the actual offline worker. A bounded generated roll
// exercises state across many chunks. No test attempts to exhaust the host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { Page } from "../tests/browser.ts";
import { B } from "../remote/shared.ts";
import { buildStreamedRoll, type KeyPool } from "../tests/fuzz/corpus.ts";
import { item, parse, recordRowsOf } from "../tests/helpers.ts";

interface Trial {
  pin: string;
  prefix: boolean;
  tail: string;
  error: string | null;
  /** Whether the refusal must arrive without asking the source for EOF. */
  immediate: boolean;
}

export async function checkElectionLimits(
  page: Page,
  wasm: Buffer,
  seed: number,
  pool: KeyPool,
): Promise<void> {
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
    { pin, prefix: true, tail: last + remainder, error: null, immediate: false },
    { pin, prefix: true, tail: "", error: "incomplete-roll", immediate: false },
    { pin, prefix: true, tail: cast, error: "invalid-record-size", immediate: true },
    { pin, prefix: true, tail: extra, error: "roll-mismatch", immediate: true },
    { pin, prefix: true, tail: last + extra, error: "invalid-roll", immediate: true },
    { pin, prefix: true, tail: last + remainder + cast, error: "unexpected-row", immediate: true },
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
      immediate: error !== "incomplete-roll",
    });
  }
  const expected = trials.map((trial) => {
    const native = spawnSync(".lake/build/bin/safevote", ["recount", trial.pin], {
      encoding: "utf8",
      input: (trial.prefix ? prefix : "") + trial.tail,
    });
    assert.equal(native.status, trial.error === null ? 0 : 1, native.stderr);
    assert.deepEqual(
      parse(native.stdout),
      trial.error === null
        ? {
            ok: true,
            version: 1,
            result: { ...summary, check: "verified-recount", receipt: "not-requested" },
          }
        : { ok: false, version: 1, error: trial.error },
    );
    return native.stdout.trimEnd();
  });
  // Send the large common prefix once. An odd chunk size cuts across key rows.
  // An immediate refusal must stop the source before its next pull.
  const replies = await page.evaluate(
    async ({ source, common, cases }) => {
      const moduleBytes = Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
      const encoder = new TextEncoder();
      const roll = encoder.encode(common);
      const results: string[] = [];
      for (const trial of cases) {
        async function* stream(): AsyncGenerator<Uint8Array> {
          if (trial.prefix) {
            for (let start = 0; start < roll.length; start += 32749)
              yield roll.subarray(start, start + 32749);
          }
          if (trial.tail) {
            const tail = encoder.encode(trial.tail);
            yield tail.subarray(0, 1);
            yield tail.subarray(1);
          }
          if (trial.immediate) throw Error("read past " + trial.error);
        }
        results.push(await globalThis.SafeVoteLean.recount(moduleBytes, trial.pin, stream()));
      }
      return results;
    },
    { source: wasm.toString("base64"), common: prefix, cases: trials },
  );
  assert.deepEqual(replies, expected);
  console.log(
    "Whole-election parity:",
    trials.length,
    "cases,",
    Buffer.byteLength(prefix + last + remainder),
    "bytes, 2048 keys, 3 admissions, 2 voters",
  );
}
