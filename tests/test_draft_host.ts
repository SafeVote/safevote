// Exercise the shared draft channel without depending on worker timing.
// A failed post leaves all input copies attached and visible to this port.
import assert from "node:assert/strict";
import { mock } from "node:test";
import { prepareCity } from "../scripts/dev/ballot.ts";
import { beginSelection, presentDraft, type DraftPort, type Job } from "../wasm/draft-worker.ts";
import { draftFixture } from "./draft-fixture.ts";

const original = draftFixture();
const input = { ...structuredClone(original), selections: [["city", ["yes"]]] as const };
const binary = Uint8Array.of(17);
const aborted = { name: "AbortError" };

function cleared(bytes: Uint8Array) {
  assert(bytes.byteLength > 0 && bytes.every((value) => value === 0), "uncleared host copy");
}

const missingSubscription = () => assert.fail("missing worker subscription");
function transport(post: (job: Job, reply: (data: unknown) => void) => void) {
  let deliver: (data: unknown) => void = missingSubscription;
  let fail: () => void = missingSubscription;
  let stopped = 0;
  const port: DraftPort = {
    subscribe(reply, onFailure) {
      deliver = reply;
      fail = onFailure;
    },
    postMessage(job) {
      post(job, deliver);
    },
    terminate() {
      stopped++;
    },
  };
  return {
    source: () => port,
    stopped: () => stopped,
    reply: (data: unknown) => deliver(data),
    fail: () => fail(),
  };
}

// A selection packet exists before the seed is validated, and a short
// string can encode to more bytes than the packet cap permits.
for (const fields of [
  { seed: new Uint8Array(31) },
  { selections: [["city", ["å".repeat(90000)]]] as const },
]) {
  const encode = mock.method(TextEncoder.prototype, "encode");
  try {
    await assert.rejects(
      beginSelection(binary, () => assert.fail("unexpected worker"), { ...input, ...fields }),
      /invalid-draft-input/,
    );
    const packet = encode.mock.calls[0]?.result;
    assert(packet instanceof Uint8Array);
    cleared(packet);
  } finally {
    mock.reset();
  }
}

for (const fail of ["select", "finish"] as const) {
  const attached: Uint8Array[] = [];
  const host = transport((job, deliver) => {
    if (job.kind === fail) {
      attached.push(...job.fields);
      if (job.kind === "select") attached.push(job.presentation);
      throw Error("transfer failed");
    }
    deliver({ kind: "select", reply: new Uint8Array(original.review) });
  });
  const beginning = beginSelection(binary, host.source, input);
  if (fail === "select") await assert.rejects(beginning, /wasm-worker/);
  else {
    const review = await beginning;
    assert(review.ok);
    await assert.rejects(review.finish(input), /wasm-worker/);
    assert.deepEqual(review.tracker, input.review.slice(4, 36));
    assert.deepEqual(review.signingInput, input.review.slice(36));
  }
  assert.equal(host.stopped(), 1);
  assert.equal(attached.length, fail === "select" ? 8 : 4);
  attached.forEach(cleared);
}

// The transport accepts the largest supported assertion. Lean chooses the
// verifier from the credential and enforces its family's exact format.
for (const length of [4213, 4214]) {
  let finishPosts = 0;
  const host = transport((job, deliver) => {
    if (job.kind === "select") deliver({ kind: job.kind, reply: new Uint8Array(original.review) });
    else if (job.kind === "finish") {
      finishPosts++;
      assert.equal(job.fields[3].length, length);
      deliver({ kind: job.kind, reply: new TextEncoder().encode("refuse ballot.signature") });
    } else assert.fail(job.kind);
  });
  const review = await beginSelection(binary, host.source, input);
  assert(review.ok);
  const finish = review.finish({ ...input, signature: new Uint8Array(length) });
  if (length === 4213) assert.deepEqual(await finish, { ok: false, error: "ballot.signature" });
  else await assert.rejects(finish, /invalid-draft-input/);
  assert.equal(finishPosts, length === 4213 ? 1 : 0);
  await assert.rejects(review.cancel(), /session.consumed/);
}

// Abort between receipt and dispatch to the awaiting caller, or immediately
// before delivery. A late worker reply still belongs to the host.
for (const late of [false, true]) {
  const controller = new AbortController();
  const reply = new Uint8Array(original.review);
  const host = transport(() => undefined);
  const beginning = beginSelection(binary, host.source, input, { signal: controller.signal });
  if (!late) host.reply({ kind: "select", reply });
  controller.abort();
  if (late) host.reply({ kind: "select", reply });
  await assert.rejects(beginning, aborted);
  cleared(reply);
  assert.equal(host.stopped(), 1);
}

// Deliver outside postMessage so an allocation failure in the listener
// cannot be caught by the original send. The caller must still settle.
{
  const host = transport(() => undefined);
  const pending = presentDraft(binary, host.source, input);
  const reply = new Uint8Array(original.presentation);
  const Bytes = Uint8Array;
  try {
    globalThis.Uint8Array = new Proxy(Bytes, {
      construct() {
        throw RangeError("allocation failed");
      },
    });
    host.reply({ kind: "present", reply });
  } finally {
    globalThis.Uint8Array = Bytes;
  }
  assert.equal(host.stopped(), 1);
  await assert.rejects(pending, /wasm-worker/);
  cleared(reply);
}

// A valid presentation for another assignment cannot supply the review's rules.
for (const key of ["definitionPin", "electionCode"]) {
  const wrong = Buffer.from(
    original.presentation
      .toString()
      .replace(
        new RegExp('"' + key + '":"[0-9a-f]{64}"'),
        '"' + key + '":"' + "ff".repeat(32) + '"',
      ),
  );
  const host = transport((job, deliver) =>
    deliver({ kind: job.kind, reply: Uint8Array.from(wrong) }),
  );
  await assert.rejects(presentDraft(binary, host.source, input), /wasm-reply/);
  assert.equal(host.stopped(), 1);
}
// Once finish has posted, a valid but cancelled submission must also be discarded.
{
  const controller = new AbortController();
  const host = transport((job, deliver) => {
    if (job.kind === "select") deliver({ kind: "select", reply: new Uint8Array(original.review) });
  });
  const review = await beginSelection(binary, host.source, input, { signal: controller.signal });
  assert(review.ok);
  const finishing = review.finish(input);
  const reply = new Uint8Array(original.submission);
  host.reply({ kind: "finish", reply });
  controller.abort();
  await assert.rejects(finishing, aborted);
  cleared(reply);
  assert.equal(host.stopped(), 1);
}

for (const malformed of [false, true]) {
  const reply = new Uint8Array(original.presentation);
  const host = transport((_job, deliver) =>
    deliver({ kind: malformed ? "begin" : "present", reply }),
  );
  const result = presentDraft(binary, host.source, input);
  if (malformed) await assert.rejects(result, /wasm-reply/);
  else {
    const shown = await result;
    assert(shown.ok);
    assert.deepEqual(shown.presentation, input.presentation);
  }
  cleared(reply);
  assert.equal(host.stopped(), 1);
}

// Cancelling consumes the review immediately, even if the acknowledgment
// is malformed or arrives after the channel was retired.
for (const fault of ["abort", "worker", "malformed"] as const) {
  const controller = new AbortController();
  const sent: Job["kind"][] = [];
  const host = transport((job, deliver) => {
    sent.push(job.kind);
    if (job.kind === "select") deliver({ kind: job.kind, reply: new Uint8Array(original.review) });
  });
  const review = await beginSelection(binary, host.source, input, { signal: controller.signal });
  assert(review.ok);
  const cancelling = review.cancel();
  await assert.rejects(review.finish(input), /session.consumed/);
  if (fault === "abort") controller.abort();
  if (fault === "worker") host.fail();
  const reply = new TextEncoder().encode(fault === "malformed" ? "cancelled!" : "cancelled");
  host.reply({ kind: "cancel", reply });
  await assert.rejects(
    cancelling,
    fault === "abort" ? aborted : fault === "worker" ? /wasm-worker/ : /wasm-reply/,
  );
  cleared(reply);
  await assert.rejects(review.cancel(), /session.consumed/);
  assert.deepEqual(sent, ["select", "cancel"]);
  assert.equal(host.stopped(), 1);
}

// A delayed worker must not extend the host seed's lifetime. A decline
// releases the statement and signing tracker before cancellation completes.
{
  const posted = Promise.withResolvers<void>();
  const cancelling = Promise.withResolvers<void>();
  const host = transport((job) => {
    if (job.kind === "select") posted.resolve();
    if (job.kind === "cancel") cancelling.resolve();
  });
  const prepare = prepareCity(binary, host.source);
  const random = mock.method(crypto, "getRandomValues");
  const declined = Error("declined");
  const borrowed = Promise.withResolvers<[Uint8Array, Uint8Array]>();
  const pending = prepare(
    input,
    "yes",
    async (message, tracker) => {
      assert(tracker);
      borrowed.resolve([message, tracker]);
      throw declined;
    },
    input.presentation,
  );
  try {
    await posted.promise;
    const seed = random.mock.calls[0]?.result;
    assert(seed instanceof Uint8Array);
    cleared(seed);
  } finally {
    mock.reset();
  }
  host.reply({ kind: "select", reply: new Uint8Array(original.review) });
  const copies = await borrowed.promise;
  await cancelling.promise;
  copies.forEach(cleared);
  host.reply({ kind: "cancel", reply: new TextEncoder().encode("cancelled") });
  await assert.rejects(pending, (error) => error === declined);
  assert.equal(host.stopped(), 1);
}

// Observe only copies of the seed supplied to this run. The challenge copy
// must be gone before either the signing callback or the cancellation reply.
for (const expired of [true, false]) {
  const copies: Uint8Array[] = [];
  const jobs: Job["kind"][] = [];
  const choosing = Promise.withResolvers<void>();
  const cancelling = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<"sign">();
  const host = transport((job, deliver) => {
    jobs.push(job.kind);
    if (job.kind === "select") deliver({ kind: job.kind, reply: new Uint8Array(original.review) });
    else if (job.kind === "finish")
      deliver({ kind: job.kind, reply: new Uint8Array(original.submission) });
    else if (job.kind === "cancel") cancelling.resolve();
    else assert.fail(job.kind);
  });
  mock.method(crypto, "getRandomValues", (dest: Uint8Array) => {
    dest.fill(expired ? 41 : 42);
    const slice = dest.slice.bind(dest);
    mock.method(dest, "slice", (start?: number, end?: number) => {
      const copy = slice(start, end);
      copies.push(copy);
      return copy;
    });
    return dest;
  });
  try {
    mock.timers.enable({ apis: ["setTimeout"] });
    let signatures = 0;
    const pending = prepareCity(binary, host.source)(
      input,
      "yes",
      async () => {
        signatures++;
        copies.forEach(cleared);
        return input.signature;
      },
      input.presentation,
      {
        signal: new AbortController().signal,
        decide(tracker) {
          assert.deepEqual(tracker, input.review.slice(4, 36));
          choosing.resolve();
          return answer.promise;
        },
      },
    );
    await choosing.promise;
    assert.equal(copies.length, 1);
    assert(copies.every((copy) => copy.every((byte) => byte === (expired ? 41 : 42))));
    mock.timers.tick(119_999);
    await Promise.resolve();
    assert.deepEqual(jobs, ["select"]);
    if (expired) {
      mock.timers.tick(1);
      await cancelling.promise;
      copies.forEach(cleared);
      // Offer a late signature while cancellation is still awaiting its worker acknowledgment.
      answer.resolve("sign");
      host.reply({ kind: "cancel", reply: new TextEncoder().encode("cancelled") });
      await assert.rejects(pending, { message: "decision-timeout" });
      assert.equal(signatures, 0);
      assert.deepEqual(jobs, ["select", "cancel"]);
    } else {
      answer.resolve("sign");
      const finished = await pending;
      assert.deepEqual(finished.submission, input.submission);
      mock.timers.tick(1);
      assert.equal(signatures, 1);
      assert.deepEqual(jobs, ["select", "finish"]);
    }
    assert.equal(host.stopped(), 1);
  } finally {
    mock.timers.reset();
    mock.reset();
  }
}

// Fresh clients in the same host share the check. Even overlapping draws
// and a cancelled review cannot pass the same seed on to another worker.
{
  let lastByte = 31;
  let workers = 0;
  let signatures = 0;
  const random = mock.method(crypto, "getRandomValues", (dest: Uint8Array) => {
    for (let i = 0; i < dest.length; i++) dest[i] = i;
    dest[31] = lastByte;
    return dest;
  });
  const prepare = (signal?: AbortSignal) => {
    const host = transport((job, deliver) => {
      assert(job.kind === "select" || job.kind === "finish");
      const bytes = job.kind === "select" ? original.review : original.submission;
      deliver({ kind: job.kind, reply: new Uint8Array(bytes) });
    });
    const run = prepareCity(
      binary,
      () => {
        workers++;
        return host.source();
      },
      signal,
    );
    return run(
      input,
      "yes",
      async () => {
        signatures++;
        return input.signature;
      },
      input.presentation,
    );
  };
  try {
    const first = prepare();
    const concurrent = assert.rejects(prepare(), /draft-entropy/);
    await Promise.all([first, concurrent]);
    const broken = mock.method(crypto.subtle, "digest", async () => {
      throw Error("digest failed");
    });
    await assert.rejects(prepare(), /digest failed/);
    broken.mock.restore();
    await assert.rejects(prepare(), /draft-entropy/);
    assert.deepEqual([workers, signatures], [1, 1]);
    lastByte++;
    const controller = new AbortController();
    const cancelled = prepare(controller.signal);
    controller.abort();
    const seed = random.mock.calls.at(-1)?.result;
    assert(seed instanceof Uint8Array);
    cleared(seed);
    await assert.rejects(cancelled, aborted);
    await assert.rejects(prepare(), /draft-entropy/);
    assert.deepEqual([workers, signatures], [1, 1]);
    lastByte++;
    await prepare();
    assert.deepEqual([workers, signatures], [2, 2]);
    assert.equal(random.mock.calls.length, 7);
    for (const call of random.mock.calls) {
      assert(call.result instanceof Uint8Array);
      cleared(call.result);
    }
  } finally {
    mock.reset();
  }
}

// The application owns the statement until its signer settles. The signer
// owns its returned signature, even when its reply arrives after cancellation.
for (const abort of [true, false]) {
  const controller = new AbortController();
  const host = transport((job, deliver) => {
    assert(job.kind === "select" || (!abort && job.kind === "finish"));
    const reply = new Uint8Array(job.kind === "select" ? original.review : original.submission);
    deliver({ kind: job.kind, reply });
    cleared(reply);
  });
  const prepare = prepareCity(binary, host.source, controller.signal);
  let borrowed: Uint8Array | undefined;
  let trackerCopy: Uint8Array | undefined;
  const pending = prepare(
    input,
    "yes",
    async (statement, tracker) => {
      borrowed = statement;
      assert(tracker);
      assert.deepEqual(tracker, input.review.slice(4, 36));
      trackerCopy = tracker;
      tracker.fill(0xa5);
      if (abort) {
        controller.abort();
        cleared(tracker);
      }
      await Promise.resolve();
      assert.deepEqual(statement, input.review.slice(36));
      return input.signature;
    },
    input.presentation,
  );
  if (abort) await assert.rejects(pending, aborted);
  else {
    const result = await pending;
    assert.deepEqual(result.submission, input.submission);
    assert.deepEqual(result.tracker, input.review.slice(4, 36));
  }
  assert(borrowed);
  cleared(borrowed);
  assert(trackerCopy);
  cleared(trackerCopy);
  assert.equal(host.stopped(), 1);
}
assert.deepEqual(binary, Uint8Array.of(17));
assert.deepEqual(input, { ...structuredClone(original), selections: [["city", ["yes"]]] });
console.log(
  "Draft host private snapshots, transfer failures, abort races and caller ownership passed",
);
