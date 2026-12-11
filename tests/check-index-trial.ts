// Verify an INDEX-03 input before timing it. Every acceptance and refusal
// below comes from the native Lean executable using the fixture's real pins.
import assert from "node:assert/strict";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import {
  checkRecording,
  propose,
  verifyAdmissionPrefix,
  verifyHead,
} from "../remote/format2/recording.ts";
import { prepareIndexTrial, type IndexProfile } from "./measure-index-fixture.ts";

async function check(profile: IndexProfile) {
  const trial = await prepareIndexTrial(profile);
  const { pins, prior, history, divergent, submission, tracker, checkpointKeys: keys } = trial;
  const expected = profile === "last-counts" ? 249 : profile === "extended" ? 248 : 125;
  const prefix = await verifyAdmissionPrefix(pins, prior, history);
  assert.equal(prefix.prior.size, 254);
  assert.equal(prefix.size, 255);
  assert.equal(prefix.priorReplacements, profile === "reissue" ? 123 : 0);
  assert.equal(prefix.replacements, profile === "reissue" ? 124 : 0);
  assert.equal(history.readUInt32BE(12), expected - 1);
  await assert.rejects(verifyAdmissionPrefix(pins, history, divergent), {
    message: "log.consistency",
  });
  if (profile === "reissue") {
    // The next packet belongs to a second voter. Their first ballot is
    // independently eligible at the authenticated ancestor, where there is room.
    const spare = await propose(pins, prior, trial.overflow);
    assert.equal(spare.revision, 1);
    assert.equal(spare.position, 254);
  }
  const candidate = await propose(pins, history, submission);
  assert.equal(candidate.position, 255);
  assert.equal(candidate.tracker, tracker);
  assert.equal(candidate.revision, expected);
  const signedAt = keys.now();
  const note = await signWithCheckpointPorts({
    mode: "test",
    origin: keys.origin,
    text: candidate.checkpoint,
    intake: { signer: keys.intake, signedAt },
    witnesses: [{ name: keys.name, signer: keys.witness, signedAt }],
  });
  const schedule = trial.schedule;
  const active = schedule
    ? { ...schedule, history, size: prefix.size, root: prefix.root }
    : undefined;
  const accepted = await checkRecording(
    pins,
    history,
    submission,
    Buffer.from(note),
    false,
    active,
  );
  assert.equal(accepted.tracker, tracker);
  assert.equal(accepted.history.readUInt32BE(12), expected);
  assert.deepEqual(await verifyHead(pins, accepted.history), { size: 256, root: accepted.root });
  await assert.rejects(propose(pins, accepted.history, trial.overflow), {
    message: "limits.exceeded",
  });
  console.log(
    profile +
      ": 256 authenticated rows, " +
      expected +
      " ballots; divergent prefix and row 257 refused.",
  );
}

const args = process.argv.slice(2);
if (args.length === 0) {
  for (const profile of ["last-counts", "extended", "reissue"] as const) await check(profile);
} else {
  const [profile] = args;
  assert(
    args.length === 1 &&
      (profile === "last-counts" || profile === "extended" || profile === "reissue"),
  );
  await check(profile);
}
