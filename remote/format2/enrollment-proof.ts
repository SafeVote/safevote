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
export interface EnrollmentScope {
  readonly definition: string;
  readonly roll: string;
  readonly code: string;
}
function pins(scope: EnrollmentScope): Buffer[] {
  return [scope.definition, scope.roll, scope.code].map((value) => {
    if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw Error("invalid-wire");
    return frame(Buffer.from(value, "hex"));
  });
}
export function requireEnrollmentScope(expected: EnrollmentScope, actual: EnrollmentScope): void {
  if (
    expected.definition !== actual.definition ||
    expected.roll !== actual.roll ||
    expected.code !== actual.code
  )
    throw Error("unverified-enrollment");
}
function request(
  scope: EnrollmentScope,
  challenge: Uint8Array,
  keys: readonly Uint8Array[],
): Buffer {
  return Buffer.concat([
    ...pins(scope),
    frame(exact(challenge, 32)),
    ...four(keys, 2049).map((value) => frame(value)),
  ]);
}
export async function prepareEnrollment(
  scope: EnrollmentScope,
  challenge: Uint8Array,
  keys: readonly Uint8Array[],
): Promise<Buffer[]> {
  const result = await setupReport(
    undefined,
    "prepare-enrollment",
    request(scope, challenge, keys),
  );
  const messages = result["messages"];
  if (!Array.isArray(messages) || messages.length !== 4) throw Error("verifier-failure");
  return messages.map((value) => operatorBytes(value, 8500));
}
export async function checkEnrollment(
  scope: EnrollmentScope,
  publicKey: Uint8Array,
  message: Uint8Array,
): Promise<void> {
  const result = await setupReport(
    undefined,
    "check-enrollment",
    Buffer.concat([...pins(scope), frame(exact(publicKey, 2049)), frame(message, 8500)]),
  );
  if (result["check"] !== "matched") throw Error("verifier-failure");
}
/** Check one canonical, key-bound reply before retaining it for a restart.
 * The caller supplies the exact transcript returned by prepareEnrollment. */
export async function verifyEnrollmentPart(
  scope: EnrollmentScope,
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): Promise<void> {
  const result = await setupReport(
    undefined,
    "verify-enrollment-part",
    Buffer.concat([
      ...pins(scope),
      frame(exact(publicKey, 2049)),
      frame(message, 8500),
      frame(exact(signature, 3405)),
    ]),
  );
  if (result["check"] !== "verified") throw Error("verifier-failure");
}
export async function verifyEnrollment(
  scope: EnrollmentScope,
  challenge: Uint8Array,
  keys: readonly Uint8Array[],
  signatures: readonly Uint8Array[],
): Promise<void> {
  const bytes = Buffer.concat([
    request(scope, challenge, keys),
    ...four(signatures, 3405).map((sig) => frame(sig)),
  ]);
  const result = await setupReport(undefined, "verify-enrollment", bytes);
  if (result["check"] !== "enrolled") throw Error("verifier-failure");
}

// An accepted roll can provision one election in this process. A caller
// cannot swap out a mutable key array after verification or reuse a receipt.
export interface VoterKeys {
  readonly profile: "test-four";
  readonly scope: EnrollmentScope;
}
interface Evidence {
  readonly keys: Buffer[];
  readonly proof: Buffer;
}
const accepted = new WeakMap<VoterKeys, Evidence>();
export interface Enrollment {
  readonly messages: readonly Buffer[];
  complete(signatures: readonly Uint8Array[]): Promise<VoterKeys>;
}
/** Claim before releasing the first message. A synchronous positive
 * acknowledgement prevents an accidental async write from authorizing it. */
export type EnrollmentClaim = (scope: EnrollmentScope, challenge: Buffer) => true;
export async function beginEnrollment(
  scope: EnrollmentScope,
  publicKeys: readonly Uint8Array[],
  claim: EnrollmentClaim,
): Promise<Enrollment> {
  const keys = four(publicKeys, 2049);
  const challenge = randomBytes(32);
  const bound = Object.freeze({ definition: scope.definition, roll: scope.roll, code: scope.code });
  const messages = await prepareEnrollment(bound, challenge, keys);
  const committed: unknown = claim(bound, Buffer.from(challenge));
  if (committed !== true) throw Error("enrollment-unavailable");
  let used = false;
  return {
    messages,
    async complete(signatures) {
      if (used) throw Error("enrollment-used");
      used = true;
      const copies = four(signatures, 3405);
      await verifyEnrollment(bound, challenge, keys, copies);
      const proof = Buffer.concat([challenge, ...copies].map((part) => frame(part)));
      const token: VoterKeys = Object.freeze({ profile: "test-four", scope: bound });
      accepted.set(token, { keys, proof });
      return token;
    },
  };
}
export function consumeEnrollment(scope: EnrollmentScope, token: VoterKeys): Evidence {
  const evidence = accepted.get(token);
  if (!evidence) throw Error("unverified-enrollment");
  accepted.delete(token);
  requireEnrollmentScope(scope, token.scope);
  return evidence;
}
