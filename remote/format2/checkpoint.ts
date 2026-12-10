// Synthetic format 2 rehearsal only. The caller authenticates the test definition,
// checks the history and supplies the exact checkpoint text rendered by Lean.
// This in-process signer models neither independent witnesses nor durable state.
import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { signWithCheckpointPorts, type CheckpointSigner } from "./checkpoint-ports.ts";
import { rowAlgorithm, signComposite } from "./composite.ts";

export {
  signWithCheckpointPorts,
  type CheckpointSigner,
  type CheckpointPorts,
} from "./checkpoint-ports.ts";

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

function localSigner({ mlDsa, p384 }: TestKey): CheckpointSigner {
  const key = testPublicKey({ mlDsa, p384 });
  return Object.freeze({
    get publicKey() {
      return key.slice();
    },
    async sign(message: Uint8Array) {
      if (!(message instanceof Uint8Array) || !message.length || message.length > 600)
        throw Error("Invalid test checkpoint input");
      return signComposite(
        rowAlgorithm,
        mlDsa,
        p384,
        message,
        Buffer.from("sv2/mldsa65-p384/checkpoint"),
      );
    },
  });
}

/** One fresh local synthetic key pair. No private key appears on the port. */
export function createCheckpointSigner(): CheckpointSigner {
  return localSigner(generateTestKey());
}

/** Compatibility adapter for tests that already own both private key objects. */
export async function signCheckpoint(request: TestCheckpoint): Promise<Bytes> {
  // Bound the number of public key exports before adapting the test roster.
  if (request.witnesses.length >= 100) throw Error("Invalid test checkpoint request");
  const { mode, origin, text, intake, witnesses } = request;
  return signWithCheckpointPorts({
    mode,
    origin,
    text,
    intake: { signer: localSigner(intake.key), signedAt: intake.signedAt },
    witnesses: witnesses.map(({ name, key, signedAt }) => ({
      name,
      signer: localSigner(key),
      signedAt,
    })),
  });
}
