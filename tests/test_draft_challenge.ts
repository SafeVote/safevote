// Run the voter's sign-or-challenge decision against the production draft Wasm.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { Worker } from "node:worker_threads";
import { DraftChecked, prepareCity } from "../scripts/dev/ballot.ts";
import type { DraftPort, Job } from "../wasm/draft-worker.ts";
import { draftFixture } from "./draft-fixture.ts";

const fixture = draftFixture();
const binary = readFileSync("build/wasm/draft.wasm");
const unexpectedSigner = async () => assert.fail("a challenged or cancelled draft reached signing");

// Observe transfers around the real worker. One test flips a byte of its
// already-produced review before delivery to the application.
function workers(tamperOffset?: number) {
  const traces: { jobs: Job["kind"][]; stopped: boolean }[] = [];
  function start(): DraftPort {
    const trace = { jobs: Array<Job["kind"]>(), stopped: false };
    traces.push(trace);
    const original = traces.length === 1;
    const thread = new Worker(new URL("../scripts/dev/holder-draft-thread.ts", import.meta.url), {
      env: {},
      execArgv: [],
    });
    return {
      subscribe(reply, fail) {
        thread.on("message", (data: unknown) => {
          if (
            original &&
            tamperOffset !== undefined &&
            data !== null &&
            typeof data === "object" &&
            "kind" in data &&
            data.kind === "select"
          ) {
            assert("reply" in data && data.reply instanceof Uint8Array);
            const byte = data.reply.at(tamperOffset);
            assert(byte !== undefined);
            data.reply[tamperOffset] = byte ^ 1;
          }
          reply(data);
        });
        thread.on("error", fail);
        thread.on("messageerror", fail);
        thread.on("exit", fail);
      },
      postMessage(job, transfer) {
        trace.jobs.push(job.kind);
        thread.postMessage(job, transfer);
      },
      terminate() {
        trace.stopped = true;
        void thread.terminate();
      },
    };
  }
  return { start, traces };
}

let draws = 0;
// The second draw uses the signed reference fixture's real seed. Its signature
// can then finish exactly one known ballot without access to a private key.
const entropy = mock.method(crypto, "getRandomValues", (bytes: Uint8Array) => bytes.fill(++draws));
try {
  const host = workers();
  const prepare = prepareCity(binary, host.start);
  let challenged: Uint8Array | undefined;
  const signal = new AbortController().signal;
  await assert.rejects(
    prepare(fixture, "yes", unexpectedSigner, fixture.presentation, {
      signal,
      async decide(tracker: Uint8Array) {
        challenged = tracker.slice();
        return "challenge";
      },
    }),
    (err: unknown) => err instanceof DraftChecked && err.matched,
  );
  assert(challenged?.length === 32);
  assert.equal(draws, 1);
  assert.deepEqual(host.traces, [
    { jobs: ["select", "cancel"], stopped: true },
    { jobs: ["select", "challenge"], stopped: true },
  ]);

  const sequence: string[] = [];
  const finished = await prepare(
    fixture,
    "yes",
    async (statement) => {
      sequence.push("sign");
      assert.deepEqual(Buffer.from(statement), fixture.review.subarray(36));
      return fixture.signature;
    },
    fixture.presentation,
    {
      signal,
      async decide(tracker: Uint8Array) {
        sequence.push("decide");
        assert.notDeepEqual(tracker, challenged);
        assert.deepEqual(Buffer.from(tracker), fixture.review.subarray(4, 36));
        return "sign";
      },
    },
  );
  assert.deepEqual(sequence, ["decide", "sign"]);
  assert.equal(draws, 2);
  assert.deepEqual(Buffer.from(finished.tracker), fixture.review.subarray(4, 36));
  assert.deepEqual(Buffer.from(finished.submission), fixture.submission);
  assert.deepEqual(host.traces[2], { jobs: ["select", "finish"], stopped: true });

  // Preserve the full valid reply envelope, changing only its tracker or
  // signing statement. Either discrepancy must fail the comparison.
  for (const offset of [4, 36]) {
    const altered = workers(offset);
    await assert.rejects(
      prepareCity(binary, altered.start)(fixture, "yes", unexpectedSigner, fixture.presentation, {
        signal,
        async decide() {
          return "challenge";
        },
      }),
      (err: unknown) => err instanceof DraftChecked && !err.matched,
    );
    assert.deepEqual(altered.traces, [
      { jobs: ["select", "cancel"], stopped: true },
      { jobs: ["select", "challenge"], stopped: true },
    ]);
  }

  const controller = new AbortController();
  const cancelled = workers();
  const reached = Promise.withResolvers<void>();
  const button = Promise.withResolvers<"sign">();
  const pending = prepareCity(binary, cancelled.start)(
    fixture,
    "yes",
    unexpectedSigner,
    fixture.presentation,
    {
      signal: controller.signal,
      decide() {
        reached.resolve();
        return button.promise;
      },
    },
  );
  const refused = assert.rejects(pending, { name: "AbortError" });
  await reached.promise;
  controller.abort();
  button.resolve("sign");
  await refused;
  assert.equal(cancelled.traces.length, 1);
  assert(cancelled.traces[0]?.stopped);
  assert(!cancelled.traces[0].jobs.includes("finish"));
} finally {
  entropy.mock.restore();
}
console.log(
  "Draft challenge matched independent Wasm recomputation, discarded both reviews and required a fresh ballot to sign.",
);
