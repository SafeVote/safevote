// A generated one-contest roll and a distinct pre-signed revision-one packet
// per voter. The test generator uses public test randomness and exits before
// the timed requests. The real admission keys stay with the supervisor.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { createCheckpointSigner, signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { frame } from "../remote/format2/recording.ts";
import type { PublicElection } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { checkpointNames } from "./guarded-rival-fixture.ts";
import { item } from "./helpers.ts";
import type { LoadFixture } from "./measure-poll-service.ts";

type SignedRoll = Pick<
  PublicElection,
  "pins" | "history" | "checkpointKeys" | "votingKeyDigest" | "canvassKeyDigest"
> &
  Pick<LoadFixture, "ballots">;

export async function signedRollFixture(
  count: number,
): Promise<SignedRoll & { view: AdmissionsView }> {
  assert(Number.isInteger(count) && count >= 2 && count <= 64);
  const intake = createCheckpointSigner(),
    witness = createCheckpointSigner();
  const voting = createTestSigner("record").publicKey,
    canvass = createTestSigner("record").publicKey;
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--guarded-scale", String(count)], {
      input: Buffer.concat([intake.publicKey, witness.publicKey, voting, canvass]),
      encoding: "utf8",
      stdio: "pipe", // Keep generator diagnostics and fixture bytes out of measurement logs.
      maxBuffer: 2 * 1024 * 1024,
    }),
  );
  assert.equal(fields.length, 19 + 6 * count);
  const get = (i: number) => item(fields, i);
  const pins = { definition: get(0).toString("hex"), election: get(1).toString("hex") };
  const { origin, name } = checkpointNames;
  const signedAt = 1800000007;
  const note = await signWithCheckpointPorts({
    mode: "test",
    origin,
    text: get(5),
    intake: { signer: intake, signedAt },
    witnesses: [{ signer: witness, name, signedAt }],
  });
  const leaves = Array.from({ length: count }, (_, i): [Buffer, Buffer] => [
    get(19 + i * 2),
    get(20 + i * 2),
  ]);
  const view: AdmissionsView = {
    rules: {
      locked: get(2),
      head: get(3),
      lock: get(4),
      note: Buffer.from(note),
      entries: fields.slice(6, 13),
      ceremony: fields.slice(13, 19),
      prior: [],
      changes: [],
    },
    leaves,
    ballots: [],
    replacements: [],
  };
  const ballots = leaves.map(([, credential], i) => {
    const start = 19 + 2 * count + 4 * i;
    const submission = Buffer.concat([
      Buffer.from("SVB1"),
      frame(get(start)),
      frame(get(start + 1)),
      frame(credential),
      Buffer.from([0, 0, 0, 1]),
      frame(get(start + 2)),
    ]);
    return { submission, tracker: get(start + 3) };
  });
  let clock = signedAt;
  return {
    pins,
    history: frameAdmissions(view),
    view,
    ballots,
    checkpointKeys: { origin, name, intake, witness, now: () => ++clock },
    votingKeyDigest: hash("sha256", voting),
    canvassKeyDigest: hash("sha256", canvass),
  };
}

// The load benchmark retains only the encoded history and the pre-signed ballots.
export async function preparedRoll(count: number): Promise<SignedRoll> {
  const { view: _view, ...fixture } = await signedRollFixture(count);
  return fixture;
}
