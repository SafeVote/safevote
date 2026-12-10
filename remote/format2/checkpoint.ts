// Synthetic format 2 rehearsal only. The caller authenticates the test definition,
// checks the history and supplies the exact checkpoint text rendered by Lean.
// This in-process signer models neither independent witnesses nor durable state.
import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { frame, operatorBytes, setupReport } from "./recording.ts";
import { rowAlgorithm, signComposite } from "./composite.ts";

type Bytes = Uint8Array<ArrayBuffer>;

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

/** Lean checks the proposed text and roster before signing and verifies the
 * finished note against the same complete roster before returning its bytes.
 * Capture public inputs and immutable key references before the first await. */
export async function signCheckpoint(request: TestCheckpoint): Promise<Bytes> {
  const { mode, origin, intake, witnesses } = request;
  if (mode !== "test" || !witnesses.length || witnesses.length >= 100)
    throw Error("Invalid test checkpoint request");
  const signers = [{ ...intake, name: origin }, ...witnesses].map(({ name, signedAt, key }) => {
    if (
      typeof name !== "string" ||
      name.length > 255 ||
      !Number.isSafeInteger(signedAt) ||
      signedAt < 0
    )
      throw Error("Invalid test checkpoint signer");
    const encoded = Buffer.from(name);
    if (encoded.toString() !== name) throw Error("Invalid test checkpoint name");
    const time = Buffer.alloc(8);
    time.writeBigUInt64BE(BigInt(signedAt));
    const pair = { mlDsa: key.mlDsa, p384: key.p384 };
    return {
      pair,
      fields: [
        frame(encoded, 255),
        frame(testPublicKey(pair), latticeBytes + pointBytes),
        frame(time, 8),
      ],
    };
  });
  const n = Buffer.alloc(4);
  n.writeUInt32BE(signers.length);
  const input = Buffer.concat([frame(request.text, 318), n, ...signers.flatMap((s) => s.fields)]);
  const messages: unknown = (await setupReport(undefined, "prepare-checkpoint", input))["messages"];
  if (!Array.isArray(messages) || messages.length !== signers.length)
    throw Error("verifier-failure");
  const signatures = signers.map(({ pair }, i) =>
    frame(
      signComposite(
        rowAlgorithm,
        pair.mlDsa,
        pair.p384,
        operatorBytes(messages[i], 600),
        Buffer.from("sv2/mldsa65-p384/checkpoint"),
      ),
      3405,
    ),
  );
  const reply = await setupReport(
    undefined,
    "finish-checkpoint",
    Buffer.concat([input, ...signatures]),
  );
  return new Uint8Array(operatorBytes(reply["note"], 1024 * 1024));
}
