// Public evidence for the pinned four-slot synthetic profile. Lean owns the
// transcript, key separation, slot binding and both signature checks.
import { randomBytes } from "node:crypto";
import { frame, operatorBytes, setupReport } from "./recording.ts";

function exact(bytes: Uint8Array, length: number): Buffer {
  if (!(bytes instanceof Uint8Array) || bytes.length !== length) throw Error("invalid-wire");
  return Buffer.from(bytes);
}
function four(values: readonly Uint8Array[], length: number): Buffer[] {
  if (!Array.isArray(values) || values.length !== 4) throw Error("invalid-wire");
  return Array.from(values, (value: Uint8Array) => exact(value, length));
}
function request(challenge: Uint8Array, keys: readonly Uint8Array[]): Buffer {
  return Buffer.concat([exact(challenge, 32), ...four(keys, 2049)].map((value) => frame(value)));
}
export async function prepareEnrollment(
  challenge: Uint8Array,
  keys: readonly Uint8Array[],
): Promise<Buffer[]> {
  const result = await setupReport(undefined, "prepare-enrollment", request(challenge, keys));
  const messages = result["messages"];
  if (!Array.isArray(messages) || messages.length !== 4) throw Error("verifier-failure");
  return messages.map((value) => operatorBytes(value, 8300));
}
export async function checkEnrollment(publicKey: Uint8Array, message: Uint8Array): Promise<void> {
  const result = await setupReport(
    undefined,
    "check-enrollment",
    Buffer.concat([frame(exact(publicKey, 2049)), frame(message, 8300)]),
  );
  if (result["check"] !== "matched") throw Error("verifier-failure");
}
export async function verifyEnrollment(
  challenge: Uint8Array,
  keys: readonly Uint8Array[],
  signatures: readonly Uint8Array[],
): Promise<void> {
  const bytes = Buffer.concat([
    request(challenge, keys),
    ...four(signatures, 3405).map((sig) => frame(sig)),
  ]);
  const result = await setupReport(undefined, "verify-enrollment", bytes);
  if (result["check"] !== "enrolled") throw Error("verifier-failure");
}

// An accepted roll can provision one election in this process. A caller
// cannot swap out a mutable key array after verification or reuse a receipt.
export interface VoterKeys {
  readonly profile: "test-four";
}
const accepted = new WeakMap<VoterKeys, Buffer[]>();
export interface Enrollment {
  readonly messages: readonly Buffer[];
  complete(signatures: readonly Uint8Array[]): Promise<VoterKeys>;
}
export async function beginEnrollment(publicKeys: readonly Uint8Array[]): Promise<Enrollment> {
  const keys = four(publicKeys, 2049);
  const challenge = randomBytes(32);
  const messages = await prepareEnrollment(challenge, keys);
  let used = false;
  return {
    messages,
    async complete(signatures) {
      if (used) throw Error("enrollment-used");
      used = true;
      await verifyEnrollment(challenge, keys, signatures);
      const token: VoterKeys = Object.freeze({ profile: "test-four" });
      accepted.set(token, keys);
      return token;
    },
  };
}
export function consumeEnrollment(token: VoterKeys): Buffer[] {
  const keys = accepted.get(token);
  if (!keys) throw Error("unverified-enrollment");
  accepted.delete(token);
  return keys;
}
