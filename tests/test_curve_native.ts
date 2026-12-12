// End-to-end host controls against the compiled Lean P-384 rehearsal driver.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

  for (const reply of ["exit 1", "echo malformed\nread -r next"]) {
    const dir = await mkdtemp(join(tmpdir(), "safevote-curve-retry-"));
    const executable = join(dir, "driver");
    const stub = join(dir, "failed-driver");
    try {
      await writeFile(
        stub,
        '#!/bin/sh\nread -r line\necho attempted >> "$0.runs"\n' + reply + "\n",
        {
          mode: 0o700,
        },
      );
      await symlink(stub, executable);
      const recovering = createNativeCurveReview({ seed, executable });
      try {
        await recovering.ready;
        const attempted = signal();
        await assert.rejects(recovering.sealAndVerify(ballot, attempted), failure);
        assert.equal(attempted.aborted, false);
        assert.equal(recovering.lastSize, undefined);
        await unlink(executable);
        await symlink(resolve(".lake/build/bin/test-curve-review"), executable);
        assert.deepEqual(await recovering.sealAndVerify(ballot, signal()), digest);
        assert.equal(await readFile(executable + ".runs", "utf8"), "attempted\n");
      } finally {
        await recovering.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
} finally {
  await Promise.all([joint.close(), baseline.close()]);
}
await assert.rejects(joint.sealAndVerify(ballot, signal()), failure);
console.log("Verified both native curve modes, refusal, retry and cancellation.");
