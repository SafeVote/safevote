// Controlled worker replies exercise the scheduling and ownership of private bytes.
// Cases: final review with no contest left yet, a pending edit, rapid edits and a
// revert, stale success and failure, duplicate review, cancellation, failure and
// retry, disposal, and verified parts in ballot order with the final marks.
import assert from "node:assert/strict";
import { item } from "./helpers.ts";
import { createCurveReviewSession, type CurveRequest } from "../ui/curve-review/session.ts";

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

const contests = [
  { id: "city", width: 2, limit: 1 },
  { id: "schools", width: 3, limit: 2 },
  { id: "library", width: 1, limit: 1 },
] as const;

type Job = {
  request: CurveRequest;
  signal: AbortSignal;
  succeed(length?: number): Uint8Array;
  fail(): void;
};

function harness(mode: "on-leave" | "on-review") {
  const jobs: Job[] = [];
  let unfinished = 0;
  const session = createCurveReviewSession(contests, mode, {
    sealAndVerify(request, signal) {
      assert.equal(unfinished, 0, "wait for a worker that ignores its abort signal");
      unfinished++;
      return new Promise<Uint8Array>((resolve, reject) => {
        const attempt = jobs.length + 1;
        jobs.push({
          request,
          signal,
          succeed(length = 32) {
            unfinished--;
            // Opaque returned bytes identify both this attempt and its input.
            const part = new Uint8Array(length);
            part.set([attempt, request.index, ...request.marks]);
            resolve(part);
            return part;
          },
          fail() {
            unfinished--;
            reject(new Error("synthetic worker failure"));
          },
        });
      });
    },
  });

  async function job(attempt: number): Promise<Job> {
    await settle();
    assert.equal(jobs.length, attempt, "expected one new seal");
    return item(jobs, attempt - 1);
  }
  const progress: number[] = [];
  const unsubscribe = session.subscribe((state) => {
    assert.equal(state.total, contests.length);
    assert.equal(state.verified, state.contests.filter((row) => row.status === "verified").length);
    progress.push(state.verified);
  });
  assert.deepEqual(progress, [0]);
  return { session, jobs, job, progress, unsubscribe };
}

function cleared(bytes: Uint8Array): void {
  assert(
    bytes.every((byte) => byte === 0),
    "discarded worker output must be cleared",
  );
}

async function reviewWithoutLeaving(mode: "on-review" | "on-leave"): Promise<void> {
  const { session, jobs, job, progress, unsubscribe } = harness(mode);
  const marks = [[1, 0], [0, 1, 1], [0]];
  for (const [index, selection] of marks.entries()) {
    const editable = [...selection];
    session.edit(index, editable);
    editable.fill(0);
  }
  if (mode === "on-review") {
    session.leave(1);
    session.leave(2);
  }
  await settle();
  assert.equal(jobs.length, 0);
  const review = session.review();
  assert.equal(session.review(), review, "concurrent reviews share one operation");
  const expected = new Map<number, number[]>();
  const transferred: Uint8Array[] = [];
  for (let attempt = 1; attempt <= contests.length; attempt++) {
    const next = await job(attempt);
    const index = next.request.index;
    assert.deepEqual(next.request.marks, marks[index]);
    assert(!expected.has(index));
    const digest = next.succeed();
    transferred[index] = digest;
    expected.set(index, Array.from(digest));
  }
  const result = await review;
  assert.equal(result.status, "verified");
  assert.deepEqual(
    result.selections.map((r) => r.id),
    contests.map((c) => c.id),
  );
  assert.deepEqual(
    result.selections.map((r) => r.marks),
    marks,
  );
  for (const [index, row] of result.selections.entries()) {
    assert.deepEqual(Array.from(row.digest), expected.get(index));
  }
  assert.equal(session.state().reviewing, false);
  assert.deepEqual([...new Set(progress)], [0, 1, 2, 3]);
  item(result.selections, 0).digest.fill(255);
  const cached = await session.review();
  assert.equal(cached.status, "verified");
  assert.deepEqual(Array.from(item(cached.selections, 0).digest), expected.get(0));
  assert.equal(jobs.length, contests.length);
  unsubscribe();
  const changes = progress.length;
  session.edit(0, [1, 0]);
  assert.equal(
    session.state().verified,
    contests.length,
    "unchanged marks reuse the verified digest",
  );
  session.edit(0, [0, 1]);
  cleared(item(transferred, 0));
  assert.deepEqual(Array.from(item(cached.selections, 0).digest), expected.get(0));
  session.dispose();
  transferred.forEach(cleared);
  assert.equal(progress.length, changes);
  assert.deepEqual(Array.from(item(cached.selections, 2).digest), expected.get(2));
}

async function obsoleteReply(rejectObsolete: boolean): Promise<void> {
  const { session, job, jobs } = harness("on-leave");
  session.edit(2, [1]);
  session.leave(2);
  const old = await job(1);
  session.edit(2, [0]);
  session.leave(2);
  session.edit(2, [1]);
  session.leave(2);
  assert.equal(old.signal.aborted, true);
  session.edit(1, [1, 0, 0]);
  session.leave(1);
  session.edit(1, [0, 1, 1]);
  session.leave(1);
  const review = session.review();
  await settle();
  assert.equal(jobs.length, 1);
  const stale = rejectObsolete ? undefined : old.succeed();
  if (rejectObsolete) old.fail();
  const expectedMarks = [[0, 0], [0, 1, 1], [1]];
  const parts = new Map<number, number[]>();
  for (let attempt = 2; attempt <= 4; attempt++) {
    const next = await job(attempt);
    if (stale) cleared(stale);
    assert(!parts.has(next.request.index));
    assert.deepEqual(next.request.marks, expectedMarks[next.request.index]);
    if (next.request.index === old.request.index) {
      assert(
        next.request.revision > old.request.revision,
        "reverted marks require a fresh attempt",
      );
    }
    assert.equal(session.state().verified, attempt - 2);
    parts.set(next.request.index, Array.from(next.succeed()));
  }
  const result = await review;
  assert.equal(result.status, "verified");
  assert.deepEqual(
    result.selections.map((r) => r.marks),
    expectedMarks,
  );
  assert.deepEqual(
    result.selections.map((r) => Array.from(r.digest)),
    [parts.get(0), parts.get(1), parts.get(2)],
  );
  session.dispose();
}

async function cancelAndResume(): Promise<void> {
  const { session, job, jobs } = harness("on-leave");
  session.leave(0);
  (await job(1)).succeed();
  await settle();
  assert.equal(session.state().verified, 1);
  const cancelled = session.review();
  const obsolete = await job(2);
  session.cancelReview();
  assert.equal((await cancelled).status, "cancelled");
  assert(obsolete.signal.aborted);
  assert.equal(session.state().verified, 1);
  const bytes = obsolete.succeed();
  await settle();
  cleared(bytes);
  assert.equal(jobs.length, 2, "cancel must clear queued work");
  const retry = session.review();
  for (const attempt of [3, 4]) {
    const next = await job(attempt);
    assert.notEqual(next.request.index, 0);
    if (next.request.index === obsolete.request.index)
      assert(next.request.revision > obsolete.request.revision);
    next.succeed();
  }
  assert.equal((await retry).status, "verified");
  session.dispose();
}

async function editDuringReview(): Promise<void> {
  const { session, job } = harness("on-leave");
  const cancelled = session.review();
  const old = await job(1);
  const index = old.request.index;
  const updated = old.request.marks.map((_, column) => Number(column === 0));
  session.edit(index, updated);
  assert.equal((await cancelled).status, "cancelled");
  assert(old.signal.aborted);
  const retry = session.review();
  old.fail();
  for (const attempt of [2, 3, 4]) (await job(attempt)).succeed();
  const result = await retry;
  assert.equal(result.status, "verified");
  assert.deepEqual(item(result.selections, index).marks, updated);
  assert.deepEqual(
    Array.from(item(result.selections, index).digest.subarray(2, 2 + updated.length)),
    updated,
  );
  session.dispose();
}

async function workerFailureAndDispose(): Promise<void> {
  const { session, job, jobs } = harness("on-review");
  const failed = session.review();
  const first = await job(1);
  first.fail();
  assert.equal((await failed).status, "failed");
  assert.equal(item(session.state().contests, first.request.index).status, "failed");
  assert.equal(session.state().verified, 0);
  const retry = session.review();
  // The failed contest can be resealed. Other queued work may be selected first.
  const seen = new Set<number>();
  for (const attempt of [2, 3, 4]) {
    const next = await job(attempt);
    seen.add(next.request.index);
    if (next.request.index === first.request.index)
      assert(next.request.revision > first.request.revision);
    next.succeed();
  }
  assert.equal(seen.size, contests.length);
  assert.equal((await retry).status, "verified");
  session.edit(1, [1, 0, 1]);
  assert.equal(session.state().verified, 2);
  const unfinished = session.review();
  const last = await job(5);
  session.dispose();
  assert.equal((await unfinished).status, "disposed");
  assert(last.signal.aborted);
  const bytes = last.succeed();
  await settle();
  cleared(bytes);
  assert(session.state().disposed);
  assert.equal((await session.review()).status, "disposed");
  assert.equal(jobs.length, 5);
}

async function invalidBackgroundDigest(): Promise<void> {
  const { session, job } = harness("on-leave");
  session.leave(1);
  const bad = await job(1);
  const bytes = bad.succeed(31);
  await settle();
  cleared(bytes);
  assert.equal(item(session.state().contests, 1).status, "failed");
  assert.equal(session.state().verified, 0);
  const review = session.review();
  for (const attempt of [2, 3, 4]) {
    const next = await job(attempt);
    if (next.request.index === 1) assert(next.request.revision > bad.request.revision);
    next.succeed();
  }
  assert.equal((await review).status, "verified");
  session.dispose();
}

async function cachedReviewCanBeCancelled(): Promise<void> {
  const { session, job, jobs } = harness("on-review");
  const warm = session.review();
  for (const attempt of [1, 2, 3]) (await job(attempt)).succeed();
  assert.equal((await warm).status, "verified");

  const cancelled = session.review();
  session.cancelReview();
  assert.equal((await cancelled).status, "cancelled");
  assert.equal(session.state().verified, 3);
  const edited = session.review();
  session.edit(0, [0, 1]);
  assert.equal((await edited).status, "cancelled");
  assert.equal(session.state().verified, 2);
  const fresh = session.review();
  const resealed = await job(4);
  assert.equal(resealed.request.index, 0);
  assert.deepEqual(resealed.request.marks, [0, 1]);
  resealed.succeed();
  const result = await fresh;
  assert.equal(result.status, "verified");
  assert.deepEqual(item(result.selections, 0).marks, [0, 1]);
  assert.equal(jobs.length, 4);
  session.dispose();
}

async function requestCachedReviewFromSubscriber(): Promise<void> {
  const { session, job, jobs } = harness("on-review");
  let requested = false;
  let received = false;
  async function requestCachedReview(): Promise<void> {
    received = (await session.review()).status === "verified";
  }
  session.subscribe((state) => {
    if (!requested && !state.reviewing && state.verified === state.total) {
      requested = true;
      void requestCachedReview();
    }
  });
  const first = session.review();
  for (const attempt of [1, 2, 3]) (await job(attempt)).succeed();
  assert.equal((await first).status, "verified");
  await settle();
  assert(requested && received, "a cached review requested from the final notification resolves");
  assert.equal(jobs.length, 3);
  session.dispose();
}

await reviewWithoutLeaving("on-review");
await reviewWithoutLeaving("on-leave");
await obsoleteReply(false);
await obsoleteReply(true);
await cancelAndResume();
await editDuringReview();
await workerFailureAndDispose();
await invalidBackgroundDigest();
await requestCachedReviewFromSubscriber();
await cachedReviewCanBeCancelled();
console.log("Curve review scheduling, cancellation, part ownership and final selections passed.");
