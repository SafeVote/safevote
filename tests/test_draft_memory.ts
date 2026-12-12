// Inspect the worker's actual WebAssembly.Memory after each job, including
// pages grown during a call. The host's returned bytes must remain usable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import type * as DraftThread from "../wasm/draft-thread.ts";
import { checkReissue, type DraftPort, type Job } from "../wasm/draft-worker.ts";
import { draftFixture } from "./draft-fixture.ts";

const binary = new Uint8Array(readFileSync("build/wasm/draft.wasm"));
const sample = draftFixture();
const copy = (bytes: Uint8Array) => new Uint8Array(bytes);
function begin(): Extract<Job, { kind: "begin" }> {
  const { pin, code, handle, credential, seed, choices, evidence } = sample;
  return {
    kind: "begin",
    binary,
    fields: [
      copy(pin),
      copy(code),
      copy(handle),
      copy(credential),
      copy(seed),
      copy(choices),
      copy(evidence),
    ],
  };
}

function selection(): Extract<Job, { kind: "select" }> {
  const { fields } = begin();
  fields[5] = copy(sample.staleSelection);
  return {
    kind: "select",
    binary,
    fields,
    presentation: copy(sample.presentation),
    digestOffset: '["sv2/select/1","'.length,
  };
}

function finish(): Extract<Job, { kind: "finish" }> {
  const { pin, code, evidence, signature } = sample;
  return { kind: "finish", fields: [copy(pin), copy(code), copy(evidence), copy(signature)] };
}

function challenge(): Extract<Job, { kind: "challenge" }> {
  return {
    kind: "challenge",
    fields: [copy(sample.review.subarray(36)), copy(sample.review.subarray(4, 36))],
  };
}

const zeroPage = Buffer.alloc(65536);
function checkThread(value: unknown): asserts value is typeof DraftThread {
  assert(value && typeof value === "object");
  assert("runDraftJob" in value && typeof value.runDraftJob === "function");
  assert("disposeDraft" in value && typeof value.disposeDraft === "function");
}

let serial = 0;
async function worker(
  inject?: (memory: WebAssembly.Memory, api: WebAssembly.Exports) => WebAssembly.Exports,
) {
  // A fresh worker has its own one-use module state. Keep only an observation
  // handle on its linear memory, with optional faults at the Wasm boundary.
  const thread: unknown = await import(`../wasm/draft-thread.ts?worker=${serial++}`);
  checkThread(thread);
  const { runDraftJob, disposeDraft } = thread;
  const { instantiate } = WebAssembly;
  let memory: WebAssembly.Memory | undefined;
  mock.method(
    WebAssembly,
    "instantiate",
    async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const instance = await instantiate(module, imports);
      const mem = instance.exports["memory"];
      assert(mem instanceof WebAssembly.Memory);
      memory = mem;
      return inject
        ? { exports: { ...instance.exports, ...inject(mem, instance.exports) } }
        : instance;
    },
  );
  async function run(job: Job) {
    try {
      return await runDraftJob(job);
    } finally {
      mock.reset();
      for (const field of job.fields) assert(field.every((b) => b === 0));
      if (job.kind === "select") assert(job.presentation.every((b) => b === 0));
    }
  }
  function cleared() {
    assert(memory && memory.buffer.byteLength > 0);
    const bytes = Buffer.from(memory.buffer);
    for (let i = 0; i < bytes.length; i += zeroPage.length) {
      if (!zeroPage.equals(bytes.subarray(i, i + zeroPage.length))) return false;
    }
    return true;
  }
  async function spent() {
    assert(cleared(), "private linear memory still contains data");
    await assert.rejects(run({ kind: "cancel", fields: [] }), /wasm-order/);
  }
  return { run, cleared, spent, dispose: disposeDraft };
}

const mib = 1024 * 1024;
const stackBytes = 8 * mib;
const linearCap = 256 * mib;

type Allocator = WebAssembly.Exports & {
  start(): number;
  malloc(size: number): number;
  free(address: number): void;
};
function checkAllocator(api: WebAssembly.Exports): asserts api is Allocator {
  for (const key of ["start", "malloc", "free"]) assert.equal(typeof api[key], "function");
}

// Only the test wraps the external ABI. Internal Lean and C allocations still use
// the module's own allocator. Linear memory never shrinks, even after free().
async function budgetWorker(exhaust = false) {
  let linear = 0;
  let initial = 0;
  let changedDepth = 0;
  let rejected = false;
  let staged = 0;
  let peak = 0;
  const live = new Map<number, number>();
  const w = await worker((memory, api) => {
    checkAllocator(api);
    initial = memory.buffer.byteLength;
    assert.throws(() => memory.grow((linearCap - initial) / 65536 + 1), RangeError);
    const stack = () => new Uint8Array(memory.buffer, 65536, stackBytes - 65536);
    return {
      start() {
        const result = api.start();
        // The pinned stack-first layout is checked at link. After start returns,
        // no Wasm frame is executing. Leave the first page (including zero) alone.
        stack().fill(0xa5);
        return result;
      },
      malloc(size: number) {
        if (exhaust && size === 16 * mib) {
          const held = [];
          for (;;) {
            const p = api.malloc(size);
            if (!p) break;
            held.push(p);
            assert(held.length < linearCap / size);
          }
          // The bridge receives the allocator's actual failure, after earlier
          // fields were allocated. Release the test-only blocks before cleanup.
          const denied = api.malloc(size);
          assert.equal(denied, 0);
          assert(held.length && live.size);
          for (const p of held) api.free(p);
          rejected = true;
          return denied;
        }
        const p = api.malloc(size);
        assert(p >= stackBytes && !live.has(p));
        live.set(p, size);
        staged += size;
        peak = Math.max(peak, staged);
        return p;
      },
      free(address: number) {
        const n = live.get(address);
        assert(n !== undefined);
        staged -= n;
        live.delete(address);
        api.free(address);
        linear = memory.buffer.byteLength;
        if (!live.size) {
          const changed = stack().findIndex((b) => b !== 0xa5);
          assert.notEqual(changed, 0, "stack watermark reached the first observed byte");
          if (changed >= 0) changedDepth = Math.max(changedDepth, stack().length - changed);
        }
      },
    };
  });
  function report(label: string, expectedPeak: number) {
    assert.equal(staged, 0);
    assert.equal(live.size, 0);
    assert.equal(peak, expectedPeak);
    assert.equal(rejected, exhaust);
    assert(initial <= linear && linear <= linearCap);
    console.log(label, { initial, linear, peakStaged: peak, changedStackBytes: changedDepth });
  }
  return { ...w, report };
}

{
  const w = await worker();
  const { pin, code, handle, credential, evidence } = sample;
  const presentation = await w.run({
    kind: "present",
    binary,
    fields: [copy(pin), copy(code), copy(handle), copy(credential), copy(evidence)],
  });
  await w.spent();
  assert(sample.presentation.equals(presentation));
}

{
  const w = await budgetWorker();
  const job = begin();
  const sum = job.fields.reduce((n, f) => n + f.length, 0);
  const review = await w.run(job);
  assert(sample.review.equals(review));
  assert(!w.cleared());
  const last = finish();
  const other = last.fields.reduce((n, f) => n + f.length, 0);
  assert(sample.submission.equals(await w.run(last)));
  await w.spent();
  await assert.rejects(w.run(challenge()), /wasm-order/);
  assert(sample.review.equals(review));
  w.report("signed begin/finish", Math.max(sum, other));
}

{
  const w = await worker();
  const review = await w.run(selection());
  assert(sample.review.equals(review));
  assert(!w.cleared());
  assert.equal(new TextDecoder().decode(await w.run({ kind: "cancel", fields: [] })), "cancelled");
  await w.spent();
  await assert.rejects(w.run(challenge()), /wasm-order/);
}
// A challenge is terminal, including when it arrives before a review exists.
{
  const w = await worker();
  await assert.rejects(w.run(challenge()), /wasm-order/);
  await assert.rejects(w.run(begin()), /wasm-order/);
}

for (const changed of [undefined, 0, 1] as const) {
  const w = await worker();
  assert(sample.review.equals(await w.run(selection())));
  const job = challenge();
  if (changed !== undefined) job.fields[changed].fill(0xa5);
  const answer = await w.run(job);
  await w.spent();
  assert.equal(
    new TextDecoder().decode(answer),
    changed === undefined ? "matched" : "draft-mismatch",
  );
  await assert.rejects(w.run(challenge()), /wasm-order/);
  await assert.rejects(w.run(finish()), /wasm-order/);
}

function isWasmFunction(
  value: WebAssembly.ExportValue | undefined,
): value is (...args: number[]) => number {
  return typeof value === "function";
}

// Check consumption in C before the worker disposes the instance on malformed
// input. A direct cancel would succeed if the rejected challenge left its token.
for (const [index, length] of [
  [0, 0],
  [0, mib + 1],
  [1, 31],
  [1, 33],
] as const) {
  let probed = false;
  const w = await worker((_memory, api) => {
    const challengeExport = api["draft_challenge"];
    const cancelExport = api["draft_cancel"];
    assert(isWasmFunction(challengeExport) && isWasmFunction(cancelExport));
    return {
      draft_challenge(...args: number[]) {
        assert.equal(challengeExport(...args), 0);
        assert.equal(cancelExport(), 0);
        probed = true;
        return 0;
      },
    };
  });
  assert(sample.review.equals(await w.run(begin())));
  const job = challenge();
  job.fields[index] = new Uint8Array(length).fill(0xa5);
  await assert.rejects(w.run(job), /wasm-reply/);
  assert(probed);
  await w.spent();
  await assert.rejects(w.run(challenge()), /wasm-order/);
}

{
  // The transport can retire a live review before the signer answers.
  // Inspect the actual reactor before any late job can trigger more cleanup.
  const w = await worker();
  const review = await w.run(selection());
  assert(sample.review.equals(review));
  assert(!w.cleared());
  w.dispose();
  assert(w.cleared(), "interrupted review left live Wasm pages");
  await assert.rejects(w.run(finish()), /wasm-order/);
  await w.spent();
  assert(sample.review.equals(review));
}
{
  const w = await worker();
  const job = begin();
  job.fields[6] = new Uint8Array();
  assert.equal(new TextDecoder().decode(await w.run(job)), "refuse invalid-wire");
  await w.spent();
}

{
  // Hashing a selection can fail before Wasm exposes any memory. The
  // transferred presentation and all private fields must still be cleared.
  const w = await worker();
  const failure = Error("digest unavailable");
  mock.method(crypto.subtle, "digest", async () => {
    throw failure;
  });
  await assert.rejects(w.run(selection()), (error) => error === failure);
  await assert.rejects(w.run(begin()), /wasm-order/);
}

{
  // A transport failure while compilation is outstanding must retire even
  // the memory that only becomes visible once instantiation resolves.
  const w = await worker();
  const starting = w.run(begin());
  w.dispose();
  await assert.rejects(starting, /wasm-order/);
  await w.spent();
}

for (const [fault, error] of [
  [{ extra: () => 0 }, /wasm-abi/],
  [{ start: () => 0 }, /wasm-init/],
  [{ malloc: () => 0 }, /wasm-memory/],
] as const) {
  const w = await worker(() => fault);
  await assert.rejects(w.run(begin()), error);
  await w.spent();
}

// A trap can leave the original buffer detached. Clear the current pages,
// even if the trap or an invalid reply prevented a review reaching the host.
for (const action of ["trap", "short", "dispose", "reenter", "finish", "cancel", "challenge"]) {
  const w = await worker((memory) => ({
    draft_begin() {
      const pointer = memory.buffer.byteLength;
      memory.grow(1);
      const bytes = new Uint8Array(memory.buffer);
      bytes[bytes.length - 1] = 0xa5;
      if (action === "trap") throw new WebAssembly.RuntimeError("draft trap");
      bytes.set(sample.review, pointer);
      return pointer;
    },
    draft_finish() {
      throw new WebAssembly.RuntimeError("finish trap");
    },
    draft_challenge() {
      memory.grow(1);
      new Uint8Array(memory.buffer).fill(0xa5, -32);
      throw new WebAssembly.RuntimeError("challenge trap");
    },
    draft_cancel() {
      throw new WebAssembly.RuntimeError("cancel trap");
    },
    draft_size: () => (action === "short" ? 36 : sample.review.length),
  }));
  if (action === "trap") await assert.rejects(w.run(begin()), /draft trap/);
  else if (action === "short") assert.equal((await w.run(begin())).length, 36);
  else {
    assert(sample.review.equals(await w.run(begin())));
    assert(!w.cleared());
    if (action === "finish") await assert.rejects(w.run(finish()), /finish trap/);
    else if (action === "challenge") await assert.rejects(w.run(challenge()), /challenge trap/);
    else if (action === "cancel")
      await assert.rejects(w.run({ kind: "cancel", fields: [] }), /cancel trap/);
    else if (action === "dispose") w.dispose();
    else await assert.rejects(w.run(begin()), /wasm-order/);
  }
  await w.spent();
}

// Exhaust the actual reactor after it accepted a review, with both pins
// already copied and the refresh proof and signature still on the host.
{
  const w = await budgetWorker(true);
  const job = begin();
  const peak = job.fields.reduce((total, field) => total + field.length, 0);
  assert(sample.review.equals(await w.run(job)));
  const signed = finish();
  signed.fields[2] = new Uint8Array(16 * mib);
  await assert.rejects(w.run(signed), /wasm-memory/);
  await w.spent();
  await assert.rejects(w.run(finish()), /wasm-order/);
  w.report("exhaustion during completion", peak);
}

// Cancellation has no input buffers. Refuse the host copy of the actual
// terminal reply after Lean has consumed the review, for both terminal jobs.
for (const action of ["cancel", "finish"]) {
  const w = await worker();
  const review = await w.run(begin());
  assert(sample.review.equals(review));
  const terminal: Job = action === "finish" ? finish() : { kind: "cancel", fields: [] };
  const expected = action === "finish" ? sample.submission : Buffer.from("cancelled");
  const allocation = Error("reply allocation denied");
  mock.method(Uint8Array.prototype, "slice", function (this: Uint8Array) {
    assert(expected.equals(this));
    throw allocation;
  });
  await assert.rejects(w.run(terminal), (error) => error === allocation);
  await w.spent();
  await assert.rejects(w.run(finish()), /wasm-order/);
  assert(sample.review.equals(review));
}

for (const exhaust of [false, true]) {
  const w = await budgetWorker(exhaust);
  const job: Job = {
    kind: "reissue",
    binary,
    fields: [
      copy(sample.pin),
      copy(sample.code),
      copy(sample.handle),
      new Uint8Array(mib),
      new Uint8Array(16 * mib),
      new Uint8Array(16 * mib),
      new Uint8Array(mib),
    ],
  };
  if (exhaust) await assert.rejects(w.run(job), /wasm-memory/);
  else {
    const [pin, code, handle, credential, evidence, nextEvidence, replacement] = job.fields;
    let accept: (data: unknown) => void;
    let fail: () => void;
    const port: DraftPort = {
      subscribe(reply, failure) {
        accept = reply;
        fail = failure;
      },
      postMessage(message, transfer) {
        assert.equal(message.kind, "reissue");
        const buffers = [...message.fields.map((f) => f.buffer), message.binary.buffer];
        assert(transfer.length === buffers.length && transfer.every((b, i) => b === buffers[i]));
        assert.equal(new Set(transfer).size, transfer.length);
        for (const [i, field] of message.fields.entries()) {
          assert.notEqual(field.buffer, job.fields[i]?.buffer);
          assert.equal(field.byteLength, job.fields[i]?.byteLength);
        }
        const received = structuredClone(message, { transfer });
        assert(
          transfer.every((b) => b.byteLength === 0),
          "sender retained a transferred buffer",
        );
        void w.run(received).then((reply) => accept({ kind: received.kind, reply }), fail);
      },
      terminate() {},
    };
    const result = await checkReissue(binary, () => port, {
      pin,
      code,
      handle,
      credential,
      evidence,
      nextEvidence,
      replacement,
    });
    assert.deepEqual(result, { ok: false, error: "invalid-wire" });
    assert.equal(evidence.byteLength, 16 * mib);
  }
  await w.spent();
  w.report(
    exhaust ? "allocator exhaustion" : "maximum reissue framing",
    (exhaust ? 1 : 34) * mib + 96,
  );
}
