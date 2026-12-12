// Run the voter's sign-or-challenge decision against the production draft Wasm.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { Worker } from "node:worker_threads";
import { DraftChecked, prepareCity } from "../scripts/dev/ballot.ts";
import type { DraftPort, Job } from "../wasm/draft-worker.ts";
import { draftFixture } from "./draft-fixture.ts";
import { parse } from "./helpers.ts";

const fixture = draftFixture();
const binary = readFileSync("build/wasm/draft.wasm");
const unexpectedSigner = async () => assert.fail("a challenged or cancelled draft reached signing");

// Observe transfers around the real worker. One test flips a byte of its
// already-produced review before delivery to the application.
function workers(tamperOffset?: number, badCancel = false) {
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
          if (
            badCancel &&
            data &&
            typeof data === "object" &&
            "kind" in data &&
            data.kind === "cancel"
          ) {
            reply({ kind: "cancel", reply: Uint8Array.of(0) });
          } else reply(data);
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

const discardedReviews = [
  { jobs: ["select", "cancel"], stopped: true },
  { jobs: ["select", "challenge"], stopped: true },
];

// The independent process receives the commitment retained at decision time.
function checkOnSecondDevice(tracker: Uint8Array, packet: Uint8Array) {
  const result = Promise.withResolvers<{ code: number; stdout: string }>();
  const child = execFile(
    process.execPath,
    ["scripts/dev/check-challenge.ts", fixture.pin.toString("hex"), fixture.code.toString("hex")],
    { timeout: 120_000, maxBuffer: 4096 },
    (error, stdout) => {
      if (error && error.code !== 1) result.reject(error);
      else result.resolve({ code: error ? 1 : 0, stdout });
    },
  );
  assert(child.stdin);
  child.stdin.once("error", result.reject);
  child.stdin.write(tracker);
  child.stdin.end(packet);
  return result.promise;
}

function cleared(bytes: Uint8Array | undefined) {
  assert(bytes && bytes.length > 0 && bytes.every((byte) => byte === 0), "uncleared disclosure");
}

async function challengeOnSecondDevice(choice: "yes" | "no" | null, alterTracker = false) {
  const host = workers();
  const prepare = prepareCity(binary, host.start);
  let challenged: Uint8Array | undefined;
  let borrowed: Uint8Array | undefined;
  await assert.rejects(
    prepare(fixture, choice, unexpectedSigner, fixture.presentation, {
      signal: new AbortController().signal,
      async decide(tracker) {
        challenged = tracker.slice();
        return "challenge";
      },
      async disclose(packet, signal) {
        assert(challenged);
        assert.equal(borrowed, undefined);
        borrowed = packet;
        assert.equal(signal.aborted, false);
        assert.deepEqual(host.traces, discardedReviews);
        const good = await checkOnSecondDevice(challenged, packet);
        assert.equal(good.code, 0);
        assert.deepEqual(parse(good.stdout), { status: "matched", contest: "city", choice });
        if (alterTracker) {
          const wrong = Buffer.from(challenged);
          wrong.writeUInt8(wrong.readUInt8(0) ^ 1);
          assert.equal((await checkOnSecondDevice(wrong, packet)).code, 1);
        }
      },
    }),
    (err: unknown) => err instanceof DraftChecked && err.matched,
  );
  assert(challenged?.length === 32);
  cleared(borrowed);
  assert.deepEqual(host.traces, discardedReviews);
  return { host, prepare, challenged };
}

let draws = 0;
// The second draw uses the signed reference fixture's real seed. Its signature
// can then finish exactly one known ballot without access to a private key.
const entropy = mock.method(crypto, "getRandomValues", (bytes: Uint8Array) => bytes.fill(++draws));
try {
  const { host, prepare, challenged } = await challengeOnSecondDevice("yes", true);
  assert.equal(draws, 1);
  const signal = new AbortController().signal;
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
      async disclose() {
        assert.fail("the cast path disclosed private ballot data");
      },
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

  await challengeOnSecondDevice("no");
  await challengeOnSecondDevice(null);

  for (const failure of ["callback", "abort"] as const) {
    const checked = workers();
    const controller = new AbortController();
    let borrowed: Uint8Array | undefined;
    const refused = Error("delivery failed");
    await assert.rejects(
      prepareCity(binary, checked.start)(fixture, "yes", unexpectedSigner, fixture.presentation, {
        signal: controller.signal,
        async decide() {
          return "challenge";
        },
        async disclose(packet, active) {
          assert.deepEqual(checked.traces, discardedReviews);
          borrowed = packet;
          if (failure === "callback") throw refused;
          controller.abort();
          assert(active.aborted);
        },
      }),
      failure === "callback" ? (error: unknown) => error === refused : { name: "AbortError" },
    );
    cleared(borrowed);
    assert.deepEqual(checked.traces, discardedReviews);
  }

  const badAck = workers(undefined, true);
  await assert.rejects(
    prepareCity(binary, badAck.start)(fixture, "yes", unexpectedSigner, fixture.presentation, {
      signal,
      async decide() {
        return "challenge";
      },
      async disclose() {
        assert.fail("the cancellation was never acknowledged");
      },
    }),
    /wasm-reply/,
  );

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
    assert.deepEqual(altered.traces, discardedReviews);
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
  "The separate checker reproduced yes, no and blank from discarded drafts. A fresh cast signed without disclosure.",
);
