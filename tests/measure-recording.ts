// After make poll-cli: node tests/measure-recording.ts BEFORE AFTER
// Two trusted local safevote executables. A fresh process for every check.
// Report only binary digests, public workload sizes and elapsed times.
import assert from "node:assert/strict";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { checkRecording, frame, propose, verifyHead } from "../remote/format2/recording.ts";
import { measureAppend, type AppendCase } from "./measure-append.ts";
import { preparedRoll } from "./measure-poll-roll.ts";

// Generate and sign once. These revision-one ballots use a single locked
// definition and one fixed roll, without amendments or replacements.
export async function recordingRequests(voters: 8 | 24 = 8): Promise<AppendCase[]> {
  const { pins, history, ballots, checkpointKeys: keys } = await preparedRoll(voters);
  const sizes = voters === 8 ? [1, 2, 4, 8] : [1, 8, 16, 24];
  const cases = [];
  let prior = history;
  const opening = await verifyHead(pins, prior);
  let root = opening.root;
  for (const [index, { submission, tracker }] of ballots.entries()) {
    const { checkpoint, ...candidate } = await propose(pins, prior, submission);
    const { position } = candidate;
    assert.equal(position, opening.size + index);
    assert(candidate.root === root && candidate.revision === 1);
    assert.equal(candidate.tracker, tracker.toString("hex"));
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
    if (sizes.includes(count)) {
      const prefix = frame(prior);
      const proposal = {
        input: Buffer.concat([prefix, submission]),
        expected: { check: "candidate", ...candidate, checkpoint: checkpoint.toString("base64") },
      };
      const input = Buffer.concat([prefix, frame(submission), note]);
      const expected = {
        check: "recorded",
        ...next,
        history: next.history.toString("base64"),
        windowHead: { size: position + 1, root: next.root, window: null },
      };
      cases.push({ pins, ballots: count, input, expected, proposal });
    }
    prior = next.history;
    root = next.root;
  }
  assert.equal(cases.length, 4);
  return cases;
}

if (import.meta.main) await measureAppend("recording", recordingRequests);
