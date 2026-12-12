// The checking host supplies its own trusted Wasm, election pins and the
// tracker observed before the voter chose to challenge this draft.
import { beginSelection, type DraftSource } from "../../wasm/draft-worker.ts";
import { decodeChallenge, type ChallengeFields } from "./challenge-packet.ts";

export async function verifyDisclosedDraft(
  binary: Uint8Array,
  thread: DraftSource,
  pins: { pin: Uint8Array; code: Uint8Array },
  tracker: Uint8Array,
  packet: Uint8Array,
): Promise<ChallengeFields["choice"]> {
  if (tracker.byteLength !== 32) throw Error("invalid-tracker");
  const fields = decodeChallenge(packet);
  const { choice, seed, handle, credential, evidence, presentation } = fields;
  // The worker snapshots selection inputs synchronously. Keep private copies
  // of the two values used after the first await, including for Buffer inputs.
  const committed = new Uint8Array(tracker);
  const statement = new Uint8Array(fields.statement);
  try {
    const review = await beginSelection(binary, thread, {
      pin: pins.pin,
      code: pins.code,
      handle,
      credential,
      evidence,
      seed,
      presentation,
      selections: [["city", choice === null ? [] : [choice]]],
    });
    if (!review.ok) throw Error(review.error);
    review.signingInput.fill(0);
    review.tracker.fill(0);
    // Lean consumes the review on either result. No signing port or review
    // object is exposed to the caller, even for a matching commitment.
    if (!(await review.challenge(statement, committed))) throw Error("draft-mismatch");
    return choice;
  } finally {
    committed.fill(0);
    statement.fill(0);
  }
}
