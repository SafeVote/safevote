// Whole-election cases for the actual offline worker. A bounded generated roll
// exercises state across many chunks. No test attempts to exhaust the host.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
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
    return reply.trimEnd();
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
      const api = globalThis.SafeVoteLean;
      const testPin = cases[0]?.pin;
      if (!testPin) throw Error("missing test pin");
      const Original = Worker;
      let started = 0;
      let terminated = 0;
      globalThis.Worker = class extends Original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          started++;
        }
        override terminate() {
          terminated++;
          super.terminate();
        }
      };
      const rejected = async (request: Promise<string>, message: string): Promise<void> => {
        const refused = await request.then(
          () => false,
          (err: unknown) => err instanceof Error && err.message === message,
        );
        if (!refused) throw Error("expected host refusal " + message);
        if (terminated !== started) throw Error("worker survived " + message);
      };
      try {
        for (const invalid of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
          await rejected(
            api.recount(moduleBytes, testPin, roll, undefined, undefined, invalid),
            "invalid-record-budget",
          );
        await rejected(
          api.recount(moduleBytes, testPin, roll, undefined, undefined, roll.length - 1),
          "record-budget-exceeded",
        );
        if (started !== 0) throw Error("worker started before budget checks");
        // Recheck the charged length when the worker asks for the record.
        if (typeof ArrayBuffer.prototype.resize === "function") {
          const growing = new ArrayBuffer(1, { maxByteLength: 2 });
          const startedRead = api.recount(
            moduleBytes,
            testPin,
            new Uint8Array(growing),
            undefined,
            undefined,
            1,
          );
          growing.resize(2);
          await rejected(startedRead, "record-budget-exceeded");
        }
        for (const budget of [0, Number.MAX_SAFE_INTEGER]) {
          const empty = await api.recount(
            moduleBytes,
            testPin,
            new Uint8Array(),
            undefined,
            undefined,
            budget,
          );
          if (empty !== JSON.stringify({ error: "empty-record", ok: false, version: 1 }))
            throw Error("empty input changed verdict");
        }

        let closed = 0;
        let reachedLimit = false;
        async function* overrun(): AsyncGenerator<Uint8Array> {
          try {
            // The first nonempty view crosses the host's internal 64 KiB split.
            yield new Uint8Array(api.maxChunkBytes + 3).subarray(1, api.maxChunkBytes + 2);
            yield new Uint8Array();
            yield roll.subarray(0, 1);
            reachedLimit = true;
            yield roll.subarray(0, 1);
            throw Error("read after overrun");
          } finally {
            closed++;
          }
        }
        await rejected(
          api.recount(moduleBytes, testPin, overrun(), undefined, undefined, api.maxChunkBytes + 2),
          "record-budget-exceeded",
        );
        if (!reachedLimit || closed !== 1) throw Error("incorrect overrun boundary or cleanup");

        // A stalled next and even a stalled return cannot delay abort or worker disposal.
        const controller = new AbortController();
        let returns = 0;
        const blocked = new Promise<IteratorResult<Uint8Array>>(() => undefined);
        const stalled: AsyncIterable<Uint8Array> = {
          [Symbol.asyncIterator]() {
            return {
              next() {
                queueMicrotask(() => controller.abort(Error("cancelled while reading")));
                return blocked;
              },
              return() {
                returns++;
                return blocked;
              },
            };
          },
        };
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            rejected(
              api.recount(moduleBytes, testPin, stalled, undefined, controller.signal, 0),
              "cancelled while reading",
            ),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(Error("stalled source blocked cancellation")), 10000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
        if (returns !== 1) throw Error("incomplete cancellation cleanup");
      } finally {
        globalThis.Worker = Original;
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
