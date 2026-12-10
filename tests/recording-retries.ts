// Both stores must key a retry on the complete signed submission. The
// tracker alone survives changes to the signature and the encrypted part.
import assert from "node:assert/strict";
import type { RecordingStore, Witness } from "../remote/format2/coordinator.ts";
import { draftFixture } from "./draft-fixture.ts";

export async function checkRecordingRetries(
  open: (initial?: Buffer) => Promise<RecordingStore>,
  sign: Witness,
): Promise<void> {
  const { evidence, submission, review, signature, changedEvidence } = draftFixture();
  const damaged = (offset: number) => {
    const bytes = Buffer.from(submission);
    bytes.writeUInt8(bytes.readUInt8(offset) ^ 1, offset);
    return bytes;
  };
  const offset = submission.indexOf(signature);
  assert(offset >= 0 && submission.lastIndexOf(signature) === offset);
  const changedSignature = damaged(offset + signature.length - 1);
  const changedPart = damaged(submission.length - 1);
  let calls = 0;
  const witness: Witness = async (checkpoint) => {
    assert.equal(++calls, 1, "only the first valid submission needs a signature");
    return sign(checkpoint);
  };

  let store = await open(evidence);
  try {
    const prior = await store.head();
    const refusals: [Buffer, RegExp][] = [
      [Buffer.alloc(16 * 1024 * 1024 + 1), /limits\.exceeded/],
      [submission.subarray(1), /invalid-wire/],
      [changedSignature, /row\.body-digest/],
      [changedPart, /ballot\.part/],
    ];
    for (const [bytes, reason] of refusals)
      await assert.rejects(store.record(prior, bytes, witness), reason);
    assert.equal(await store.resume(witness), undefined);
    assert.deepEqual(await store.head(), prior);
    assert.equal(calls, 0);

    const expected = { size: prior.size, root: prior.root };
    const bytes = Buffer.from(submission);
    const work = store.record(expected, bytes, witness);
    expected.root = "00".repeat(32);
    bytes.fill(0);
    const receipt = await work;
    assert.equal(receipt.position, prior.size);
    assert.equal(receipt.tracker, review.subarray(4, 36).toString("hex"));
    assert.equal(receipt.revision, 2);
    assert.deepEqual(receipt.history, changedEvidence);
    const tip = { size: prior.size + 1, root: receipt.root, history: changedEvidence };

    // Retry from the original head, even after restart and a durable freeze.
    for (const [frozen, reason] of [
      [false, /stale-head/],
      [true, /recording-frozen/],
    ] as const) {
      if (frozen) await store.freeze(tip);
      store.close();
      store = await open();
      for (const changed of [changedSignature, changedPart])
        await assert.rejects(store.record(prior, changed, witness), reason);
      const copy = Buffer.from(submission);
      const retry = store.record(prior, copy, witness);
      copy.fill(0);
      assert.deepEqual(await retry, receipt);
      assert.deepEqual(await store.state(), { ...tip, frozen });
      assert.equal(await store.resume(witness), undefined);
      assert.equal(calls, 1);
    }
  } finally {
    store.close();
  }
}
