// Synthetic signed ballots, generated before any measurement.
import assert from "node:assert/strict";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { checkRecording, propose, verifyHead } from "../remote/format2/recording.ts";
import { preparedRoll } from "./measure-poll-roll.ts";
import { pendingInput } from "./pending-fixture.ts";

export interface PendingWorkload {
  pin: string;
  election: string;
  cases: {
    input: string;
    expected: { size: number; root: string; position: number; revision: number };
  }[];
}

export async function growing(voters: 8 | 24): Promise<PendingWorkload> {
  const sizes = voters === 8 ? [1, 2, 4, 8] : [1, 8, 16, 24];
  const { pins, history, ballots, checkpointKeys: keys } = await preparedRoll(voters);
  const cases = [];
  let current = history;
  let prior = await verifyHead(pins, current);
  for (const [index, { submission, tracker }] of ballots.entries()) {
    const { checkpoint, position } = await propose(pins, current, submission);
    assert.equal(position, prior.size);
    const signedAt = keys.now();
    const note = await signWithCheckpointPorts({
      mode: "test",
      origin: keys.origin,
      text: checkpoint,
      intake: { signer: keys.intake, signedAt },
      witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
    });
    const recorded = await checkRecording(pins, current, submission, Buffer.from(note));
    current = recorded.history;
    assert.equal(recorded.tracker, tracker.toString("hex"));
    const head = { size: position + 1, root: recorded.root };
    if (sizes.includes(index + 1))
      cases.push({
        input: pendingInput(prior, tracker, submission, current).toString("base64"),
        expected: { ...head, position, revision: 1 },
      });
    prior = head;
  }
  assert.equal(cases.length, sizes.length);
  return { pin: pins.definition, election: pins.election, cases };
}
