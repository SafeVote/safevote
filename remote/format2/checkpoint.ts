// Synthetic format 2 rehearsal only. The caller authenticates the test definition,
// checks the history and supplies the exact checkpoint text rendered by Lean.
// This in-process signer models neither independent witnesses nor durable state.
import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import {
  maxSignatures,
  printCheckpoint,
  printNote,
  readCheckpoint,
  signLine,
  type Bytes,
  type SignatureType,
} from "../../engine/log.ts";
import { rowAlgorithm, signComposite } from "./composite.ts";

export interface TestKey {
  readonly mlDsa: KeyObject;
  readonly p384: KeyObject;
}

export function generateTestKey(): TestKey {
  return {
    mlDsa: generateKeyPairSync("ml-dsa-65").privateKey,
    p384: generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey,
  };
}

const latticeBytes = 1952;
const pointBytes = 97;

/** Uncompressed format 2 row public key. Never serialize either private key. */
export function testPublicKey({ mlDsa, p384 }: TestKey): Bytes {
  if (
    mlDsa.type !== "private" ||
    mlDsa.asymmetricKeyType !== "ml-dsa-65" ||
    p384.type !== "private" ||
    p384.asymmetricKeyType !== "ec" ||
    p384.asymmetricKeyDetails?.namedCurve !== "secp384r1"
  )
    throw Error("Expected a test ML-DSA-65 and P-384 private key pair");
  const lattice = createPublicKey(mlDsa).export({ type: "spki", format: "der" });
  const point = createPublicKey(p384).export({ type: "spki", format: "der" });
  // The subjectPublicKey BIT STRING is the final field of SubjectPublicKeyInfo.
  // Check both complete, fixed algorithm headers before taking the raw material.
  if (
    lattice.subarray(0, -latticeBytes).toString("hex") !==
      "308207b2300b0609608648016503040312038207a100" ||
    point.subarray(0, -pointBytes).toString("hex") !==
      "3076301006072a8648ce3d020106052b81040022036200" ||
    point.at(-pointBytes) !== 4
  )
    throw Error("Unexpected test public key encoding");
  return new Uint8Array(
    Buffer.concat([lattice.subarray(-latticeBytes), point.subarray(-pointBytes)]),
  );
}

interface TimedKey {
  readonly key: TestKey;
  readonly signedAt: number;
}

export interface TestCheckpoint {
  readonly mode: "test";
  readonly origin: string;
  readonly text: Uint8Array;
  readonly intake: TimedKey;
  readonly witnesses: readonly (TimedKey & { readonly name: string })[];
}

const checkpointType: SignatureType = {
  id: new Uint8Array(Buffer.from("\xffsv2/subtree/v1/mldsa65-p384\0", "latin1")),
  form: "subtree/v1",
  parts: [
    {
      name: "mldsa65-p384",
      keyBytes: latticeBytes + pointBytes,
      signatureBytes: 3405,
      // This signing descriptor is never offered as a verifier.
      verify: () => Promise.reject(Error("Verify format 2 checkpoints with Lean")),
    },
  ],
};

export async function signCheckpoint(request: TestCheckpoint): Promise<Bytes> {
  const { mode, origin, intake, witnesses } = request;
  // At most 255 bytes of origin, 16 decimal digits, 44 of base64 and three LF.
  if (
    mode !== "test" ||
    request.text.length > 318 ||
    !witnesses.length ||
    witnesses.length >= maxSignatures
  )
    throw Error("Invalid test checkpoint request");
  const text = Buffer.from(request.text);
  const parsed = readCheckpoint(text);
  if (parsed.origin !== origin || parsed.extensions.length || !text.equals(printCheckpoint(parsed)))
    throw Error("Unexpected test checkpoint text");

  const signers = [{ ...intake, name: origin }, ...witnesses].map(({ name, signedAt, key }) => ({
    name,
    signedAt,
    key,
    material: testPublicKey(key),
  }));
  // Match CheckpointTrust.ok, even when only half of a key is shared.
  if (
    new Set(signers.map((s) => s.name)).size !== signers.length ||
    new Set(signers.map((s) => Buffer.from(s.material).toString("hex", 0, latticeBytes))).size !==
      signers.length ||
    new Set(signers.map((s) => Buffer.from(s.material).toString("hex", latticeBytes))).size !==
      signers.length
  )
    throw Error("Test checkpoint signers must be distinct");
  const lines = await Promise.all(
    signers.map(({ name, signedAt, key, material }) =>
      signLine(
        name,
        { type: checkpointType, material },
        text,
        (_part, message) =>
          Promise.resolve(
            signComposite(
              rowAlgorithm,
              key.mlDsa,
              key.p384,
              message,
              Buffer.from("sv2/mldsa65-p384/checkpoint"),
            ),
          ),
        signedAt,
      ),
    ),
  );
  return printNote({ text, lines });
}
