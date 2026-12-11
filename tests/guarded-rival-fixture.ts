// Two independently valid revision-2 ballots descending from the same
// supervised, witnessed opening. Each run has fresh synthetic signing keys.
import assert from "node:assert/strict";
import {
  createCheckpointSigner,
  signWithCheckpointPorts,
  type CheckpointSigner,
} from "../remote/format2/checkpoint.ts";
import { propose, verifyHead, type Head, type Proposal } from "../remote/format2/recording.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { revisionInputs, revisionPackets } from "../specs/mbt/revision-rival-runner.ts";
import { item } from "./helpers.ts";

export const checkpointNames = {
  origin: "log.example/lock",
  name: "witness.example/review",
} as const;

export async function guardedRivalFixture(): Promise<
  ReturnType<typeof revisionPackets> & {
    intake: CheckpointSigner;
    witness: CheckpointSigner;
    voting: Buffer;
    canvass: Buffer;
    signedAt: number;
    fields: Buffer[];
    opening: Uint8Array;
    head: Head;
    left: Proposal;
    right: Proposal;
  }
> {
  const intake = createCheckpointSigner();
  const witness = createCheckpointSigner();
  const voting = createTestSigner("record").publicKey;
  const canvass = createTestSigner("record").publicKey;
  const fields = revisionInputs(
    Buffer.concat([intake.publicKey, witness.publicKey, voting, canvass]),
  );
  const { origin, name } = checkpointNames;
  const signedAt = 1800000009;
  const opening = await signWithCheckpointPorts({
    mode: "test",
    origin,
    text: item(fields, 35),
    intake: { signer: intake, signedAt },
    witnesses: [{ signer: witness, name, signedAt }],
  });
  const { pins, initial, oldTracker, a, b } = revisionPackets(fields, Buffer.from(opening));
  const head = await verifyHead(pins, initial);
  assert.equal(head.size, 9);
  // Lean validates both signed packets against H9. Only the first one
  // will ever get a checkpoint signature in this election.
  const [left, right] = await Promise.all([
    propose(pins, initial, a.submission),
    propose(pins, initial, b.submission),
  ]);
  for (const [candidate, ballot, index] of [
    [left, a, 6],
    [right, b, 31],
  ] as const) {
    assert.equal(candidate.revision, 2);
    assert.equal(candidate.position, head.size);
    assert.equal(candidate.root, head.root);
    assert.equal(candidate.tracker, ballot.tracker);
    assert.deepEqual(candidate.checkpoint, item(fields, index));
  }
  assert.notEqual(left.tracker, right.tracker);
  assert(!left.checkpoint.equals(right.checkpoint));
  return {
    intake,
    witness,
    voting,
    canvass,
    signedAt,
    fields,
    opening,
    pins,
    initial,
    oldTracker,
    a,
    b,
    head,
    left,
    right,
  };
}
