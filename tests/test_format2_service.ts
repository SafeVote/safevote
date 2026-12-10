// Only this composition root knows the synthetic signing keys and the store.
// Each caller receives a separate capability, with no provisioning operations.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electionService } from "../remote/format2/service.ts";
import { setupTestElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { readNote } from "./reference/log.ts";

function unexpected(): never {
  throw Error("unexpected-signer");
}
const retired = { voting: unexpected, canvass: unexpected, count: unexpected, witness: unexpected };
const dir = mkdtempSync(join(tmpdir(), "sv2-service-"));
try {
  const { pin, election, view } = amendedFixture();
  const { evidence, submission, changedEvidence } = draftFixture();
  const signed = readNote(view.rules.note);
  const ballotStore = await openRecordingStore(
    join(dir, "ballot.db"),
    { definition: pin, election },
    evidence,
  );
  try {
    let calls = 0;
    const ports = electionService(ballotStore, async (checkpoint) => {
      calls++;
      assert(checkpoint.equals(signed.text));
      return view.rules.note;
    });
    assert.deepEqual(
      new Set(Reflect.ownKeys(ports)),
      new Set(["operator", "recovery", "registrar", "voter"]),
    );
    assert.deepEqual(new Set(Reflect.ownKeys(ports.voter)), new Set(["cast", "head"]));
    assert.deepEqual(Reflect.ownKeys(ports.registrar), ["replace"]);
    assert.deepEqual(Reflect.ownKeys(ports.operator), ["finish"]);
    assert.deepEqual(Reflect.ownKeys(ports.recovery), ["resume"]);
    assert(Object.isFrozen(ports) && Object.values(ports).every(Object.isFrozen));
    const { cast, head } = ports.voter;
    const current = await head();
    await assert.rejects(cast(current, Buffer.alloc(0)), /limits.exceeded/);
    await assert.rejects(cast(current, Buffer.alloc(16 * 1024 * 1024 + 1)), /limits.exceeded/);
    await assert.rejects(cast(current, submission.subarray(1)), /invalid-wire/);
    await assert.rejects(cast({ ...current, size: current.size + 1 }, submission), /stale-head/);
    assert.equal(calls, 0);
    const liveHead = { ...current };
    const bytes = Buffer.from(submission);
    // An extra argument cannot supply a witness, even from untyped JS.
    // @ts-expect-error Cast accepts a public head and submission only.
    const pending = cast(liveHead, bytes, unexpected);
    liveHead.root = "00".repeat(32);
    bytes.fill(0);
    const saved = await pending;
    assert.equal(saved.position, current.size);
    assert.deepEqual(saved.history, changedEvidence);
    assert.deepEqual(await cast(current, submission), saved);
    assert.equal(calls, 1);
    assert.deepEqual(await head(), {
      size: current.size + 1,
      root: saved.root,
      history: changedEvidence,
    });
  } finally {
    ballotStore.close();
  }

  // Lose the witness after reservation, discard the service and reopen the
  // same database with the original, independently retained pins.
  const path = join(dir, "fresh.db");
  const { pins, history, reissue, replacement, operators, primary } = await setupTestElection();
  const initial = await openRecordingStore(path, pins, history);
  const prior = await initial.head();
  try {
    const { registrar, operator, recovery } = electionService(initial, async () => {
      throw Error("witness-offline");
    });
    await assert.rejects(registrar.replace(prior, reissue, primary.credential), /amend.credential/);
    await assert.rejects(registrar.replace(prior, reissue, Buffer.alloc(0)), /limits.exceeded/);
    assert.equal(await recovery.resume(), undefined);
    const body = Buffer.from(reissue);
    const credential = Buffer.from(replacement.credential);
    const pending = registrar.replace(prior, body, credential);
    body.fill(0);
    credential.fill(0);
    await assert.rejects(pending, /witness-offline/);
    await assert.rejects(operator.finish(prior, retired, "rehearsal"), /recording-pending/);
  } finally {
    initial.close();
  }
  const reopened = await openRecordingStore(path, pins);
  try {
    const { recovery, voter, registrar, operator } = electionService(reopened, async (checkpoint) =>
      operators.witness(checkpoint),
    );
    const completed = await recovery.resume();
    assert(completed && "newCredential" in completed);
    assert.equal(completed.position, prior.size);
    assert.deepEqual(await registrar.replace(prior, reissue, replacement.credential), completed);
    assert.equal(await recovery.resume(), undefined);
    const latest = await voter.head();
    assert.deepEqual(latest.history, completed.history);
    await assert.rejects(operator.finish(prior, retired, "rehearsal"), /stale-head/);
    const signers = { ...operators };
    const expected = { ...latest };
    const closing = operator.finish(expected, signers, "rehearsal");
    expected.size = 0;
    Object.assign(signers, retired);
    const result = await closing;
    assert.equal(result.tally.subarray(0, 4).toString(), "SVT1");
    assert.deepEqual(await operator.finish(latest, retired, "rehearsal"), result);
    await assert.rejects(operator.finish(latest, retired, unexpected), /journal-conflict/);
    await assert.rejects(voter.cast(latest, submission), /recording-frozen/);
  } finally {
    reopened.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Format 2 service: isolated ports, exact cast and replay, recovered replacement, verified rehearsal and refused frozen intake",
);
