// End-to-end host controls against the compiled Lean P-384 rehearsal driver.
import assert from "node:assert/strict";
import { createNativeCurveReview } from "../ui/curve-review/native.ts";
import type { CurveRequest } from "../ui/curve-review/session.ts";

const seed = new Uint8Array(32).fill(17);
const joint = createNativeCurveReview({ seed });
const baseline = createNativeCurveReview({ seed, mode: "baseline" });
const ballot: CurveRequest = {
  id: "council",
  index: 0,
  revision: 1,
  width: 2,
  limit: 1,
  marks: [0, 1],
};
const signal = () => AbortSignal.timeout(30_000);
const failure = { message: "Curve review unavailable" };

try {
  await Promise.all([joint.ready, baseline.ready]);
  const digest = await joint.sealAndVerify(ballot, signal());
  assert.equal(digest.length, 32);
  assert.deepEqual(await baseline.sealAndVerify(ballot, signal()), digest);
  assert(joint.lastSize !== undefined && joint.lastSize > 0);
  assert.equal(baseline.lastSize, joint.lastSize);

  await assert.rejects(joint.sealAndVerify({ ...ballot, id: "two words" }, signal()), failure);
  // Well-formed bits reach Lean. Marking two options exceeds the signed shape's limit.
  await assert.rejects(joint.sealAndVerify({ ...ballot, marks: [1, 1] }, signal()), failure);
  assert.equal(joint.lastSize, undefined);
  assert.deepEqual(await joint.sealAndVerify(ballot, signal()), digest);

  const controller = new AbortController();
  const pending = joint.sealAndVerify(ballot, controller.signal);
  const concurrent = joint.sealAndVerify(ballot, signal());
  controller.abort();
  await Promise.all([assert.rejects(pending, failure), assert.rejects(concurrent, failure)]);
  assert.deepEqual(await joint.sealAndVerify(ballot, signal()), digest);
  assert.notDeepEqual(await joint.sealAndVerify({ ...ballot, revision: 2 }, signal()), digest);
} finally {
  await Promise.all([joint.close(), baseline.close()]);
}
await assert.rejects(joint.sealAndVerify(ballot, signal()), failure);
console.log("Verified both native curve modes, refusal, retry and cancellation.");
