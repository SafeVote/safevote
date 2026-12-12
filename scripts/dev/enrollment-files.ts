// Private, synthetic four-key rehearsal only. Transport file bytes separately
// from the trusted key digest, approved pins and signing transcript digest.
// The holder keeps the device and checks its ballot assignment separately.
import { hash } from "node:crypto";
import type { TestDevice } from "../../remote/format2/device.ts";
import type { ExternalEnrollment } from "../../remote/format2/enrollment.ts";
import { prepareEnrollment, type EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";

const keySize = 2049;
const signatureSize = 3405;
const requestSize = 32 + 4 * keySize;
const slot = 2; // first, quiet, second, replacement

export interface EnrollmentFile {
  readonly bytes: Buffer;
  /** Lowercase SHA-256 of the public key or of the exact message to sign. */
  readonly digest: string;
}

function copy(raw: unknown, size: number): Buffer {
  if (!(raw instanceof Uint8Array) || raw.byteLength !== size) throw Error("invalid-wire");
  const bytes = Buffer.alloc(size);
  bytes.set(raw);
  return bytes;
}
function pins({ definition, roll, code }: EnrollmentScope) {
  return Object.freeze({ definition, roll, code });
}

export function enrollmentKey(device: Pick<TestDevice, "publicKey">): EnrollmentFile {
  const bytes = copy(device.publicKey, keySize);
  return { bytes, digest: hash("sha256", bytes) };
}

// Both parties reconstruct the one allowed transcript using Lean. No pins,
// slot number, or digest in a file can choose what the holder approves.
async function transcript(scope: EnrollmentScope, publicKey: Buffer, bytes: Buffer) {
  const keys = Array.from({ length: 4 }, (_, i) =>
    bytes.subarray(32 + keySize * i, 32 + keySize * (i + 1)),
  );
  if (!keys[slot]?.equals(publicKey)) throw Error("enrollment.key");
  const messages = await prepareEnrollment(scope, bytes.subarray(0, 32), keys);
  const message = messages[slot];
  if (!message) throw Error("verifier-failure");
  return message;
}

/** Organizer side. PendingRoll claims the challenge before calling this port
 * and verifies all four signatures together before releasing a roll. */
export function externalEnrollment(
  key: Uint8Array,
  expectedKeyDigest: string,
  exchange: (request: EnrollmentFile, scope: EnrollmentScope) => Promise<Uint8Array>,
): ExternalEnrollment {
  const publicKey = copy(key, keySize);
  if (hash("sha256", publicKey) !== expectedKeyDigest) throw Error("enrollment.key");
  return authenticatedEnrollment(publicKey, exchange);
}

/** The file path checks an independent digest above. A paired connection
 * authenticates the sender before accepting these bytes. Both use the same
 * Lean enrollment transcript and roll verification. */
export function authenticatedEnrollment(
  key: Uint8Array,
  exchange: (request: EnrollmentFile, scope: EnrollmentScope) => Promise<Uint8Array>,
): ExternalEnrollment {
  const publicKey = copy(key, keySize);
  return Object.freeze({
    get publicKey() {
      return copy(publicKey, keySize);
    },
    async enroll(
      scope: EnrollmentScope,
      message: Uint8Array,
      challenge: Uint8Array,
      keys: readonly Uint8Array[],
    ) {
      if (
        !Array.isArray(keys) ||
        keys.length !== 4 ||
        !(message instanceof Uint8Array) ||
        !message.length ||
        message.length > 8500
      )
        throw Error("invalid-wire");
      const approved = pins(scope);
      const expected = copy(message, message.length);
      const bytes = Buffer.concat([
        copy(challenge, 32),
        ...Array.from({ length: 4 }, (_, i) => copy(keys[i], keySize)),
      ]);
      const exact = await transcript(approved, publicKey, bytes);
      if (!exact.equals(expected)) throw Error("unverified-enrollment");
      const digest = hash("sha256", exact);
      const response = copy(await exchange({ bytes, digest }, approved), 32 + signatureSize);
      if (response.toString("hex", 0, 32) !== digest) throw Error("unverified-enrollment");
      return response.subarray(32);
    },
  });
}

/** Holder side. The request is a 32-byte challenge and four ordered keys.
 * Return the digest of the approved transcript followed by its signature. */
export async function answerEnrollment(
  device: Pick<TestDevice, "publicKey" | "enroll">,
  approved: EnrollmentScope,
  expectedDigest: string,
  request: Uint8Array,
  signal?: AbortSignal,
): Promise<Buffer> {
  signal?.throwIfAborted();
  const scope = pins(approved);
  const bytes = copy(request, requestSize);
  const enroll = device.enroll.bind(device);
  const message = await transcript(scope, copy(device.publicKey, keySize), bytes);
  const digest = hash("sha256", message);
  if (digest !== expectedDigest) throw Error("unverified-enrollment");
  // Cancellation during transcript verification must not consume the key.
  // An operation already dispatched can finish, but its proof stays local.
  signal?.throwIfAborted();
  const reply = await enroll(scope, message);
  signal?.throwIfAborted();
  const signature = copy(reply, signatureSize);
  const response = Buffer.alloc(32 + signatureSize);
  response.write(digest, 0, 32, "hex");
  response.set(signature, 32);
  return response;
}
