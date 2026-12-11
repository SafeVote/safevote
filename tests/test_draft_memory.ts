// Inspect the worker's actual WebAssembly.Memory after each job, including
// pages grown during a call. The host's returned bytes must remain usable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import type * as DraftThread from "../wasm/draft-thread.ts";
import type { Job } from "../wasm/draft-worker.ts";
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

function finish(): Job {
  const { pin, code, evidence, signature } = sample;
  return { kind: "finish", fields: [copy(pin), copy(code), copy(evidence), copy(signature)] };
}

const zeroPage = Buffer.alloc(65536);
function checkThread(value: unknown): asserts value is typeof DraftThread {
  assert(value && typeof value === "object");
  assert("runDraftJob" in value && typeof value.runDraftJob === "function");
  assert("disposeDraft" in value && typeof value.disposeDraft === "function");
}

let serial = 0;
async function worker(inject?: (memory: WebAssembly.Memory) => WebAssembly.Exports) {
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
      return inject ? { exports: { ...instance.exports, ...inject(mem) } } : instance;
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
  const w = await worker();
  const review = await w.run(begin());
  assert(sample.review.equals(review));
  assert(!w.cleared());
  const submission = await w.run(finish());
  await w.spent();
  assert(sample.submission.equals(submission));
  assert(sample.review.equals(review));
}
{
  const w = await worker();
  const review = await w.run(selection());
  assert(sample.review.equals(review));
  assert(!w.cleared());
  assert.equal(new TextDecoder().decode(await w.run({ kind: "cancel", fields: [] })), "cancelled");
  await w.spent();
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
for (const action of ["trap", "short", "dispose", "reenter", "finish", "cancel"]) {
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
    else if (action === "cancel")
      await assert.rejects(w.run({ kind: "cancel", fields: [] }), /cancel trap/);
    else if (action === "dispose") w.dispose();
    else await assert.rejects(w.run(begin()), /wasm-order/);
  }
  await w.spent();
}
