// Synthetic only. No exported fixture contains a private key. These callbacks
// keep test keys in this process and sign in one prescribed context each.
import { readCheckpoint } from "../engine/log.ts";
import { generateTestKey, signCheckpoint, testPublicKey } from "../remote/format2/checkpoint.ts";
import type { fixtureKey } from "./sig/composite.ts";

export interface FreshVoter {
  handle: Buffer;
  credential: Buffer;
  sign(signingInput: Uint8Array): Buffer;
}

export interface FreshRecording {
  pin: Buffer;
  code: Buffer;
  evidence: Buffer;
  primary: FreshVoter;
  second: FreshVoter;
  witness(checkpoint: Buffer): Promise<Uint8Array>;
}

export function freshVoter(
  handle: Uint8Array,
  credential: Uint8Array,
  owner: ReturnType<typeof fixtureKey>,
): FreshVoter {
  return {
    handle: Buffer.from(handle),
    credential: Buffer.from(credential),
    sign: (input) =>
      Buffer.from(owner.sign(input, Buffer.from("sv2/mldsa65-p384/ballot-header")).sig),
  };
}

export function freshCheckpoints(
  origin: string,
  name: string,
): {
  intakeKey: Uint8Array;
  witnessKey: Uint8Array;
  witness: FreshRecording["witness"];
} {
  const intake = generateTestKey();
  const witness = generateTestKey();
  return {
    intakeKey: testPublicKey(intake),
    witnessKey: testPublicKey(witness),
    witness(text) {
      // Same synthetic clock as the independent view generator.
      const time = 1800000000 + readCheckpoint(text).size;
      return signCheckpoint({
        mode: "test",
        origin,
        text,
        intake: { key: intake, signedAt: time },
        witnesses: [{ name, key: witness, signedAt: time + 1 }],
      });
    },
  };
}
