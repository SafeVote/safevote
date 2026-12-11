// After make poll-cli: node tests/measure-recording.ts BEFORE AFTER
// Two trusted local safevote executables. A fresh process for every check.
// Report only binary digests, public workload sizes and elapsed times.
import assert from "node:assert/strict";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { checkRecording, frame, propose, verifyHead } from "../remote/format2/recording.ts";
import { measureAppend, type AppendCase } from "./measure-append.ts";
import { preparedRoll } from "./measure-poll-roll.ts";

// Generate and sign once. These revision-one ballots use a single locked
// definition and an eight-voter roll, without amendments or replacements.
export async function recordingRequests(): Promise<AppendCase[]> {
  const { pins, history, ballots, checkpointKeys: keys } = await preparedRoll(8);
  const cases = [];
  let prior = history;
  const opening = await verifyHead(pins, prior);
  for (const [index, { submission, tracker }] of ballots.entries()) {
    const { checkpoint, position } = await propose(pins, prior, submission);
    assert.equal(position, opening.size + index);
    const signedAt = keys.now();
    const note = Buffer.from(
      await signWithCheckpointPorts({
        mode: "test",
        text: checkpoint,
        origin: keys.origin,
        intake: { signer: keys.intake, signedAt },
        witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
      }),
    );
    const next = await checkRecording(pins, prior, submission, note);
    assert(
      next.position === position && next.revision === 1 && next.tracker === tracker.toString("hex"),
    );
    const count = index + 1;
    if ([1, 2, 4, 8].includes(count)) {
      const input = Buffer.concat([frame(prior), frame(submission), note]);
      const expected = {
        check: "recorded",
        ...next,
        history: next.history.toString("base64"),
        windowHead: { size: position + 1, root: next.root, window: null },
      };
      cases.push({ pins, ballots: count, input, expected });
    }
    prior = next.history;
  }
  assert.equal(cases.length, 4);
  return cases;
}

if (import.meta.main) await measureAppend("recording", recordingRequests);
