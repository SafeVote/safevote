// Ephemeral synthetic keys only. Lean produces the exact signing input and
// verifies the resulting row. This adapter neither authorizes an election
// nor stores private keys, and cannot choose an arbitrary signing context.
import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { generateTestKey, testPublicKey, type TestKey } from "./checkpoint.ts";
import { signComposite, signDeviceBallot } from "./composite.ts";

export interface TestSigner {
  readonly publicKey: Buffer;
  /** Supply the independently known definition or election digest for signed rows. */
  sign(rowType: string, input: Uint8Array, scope?: string): Buffer;
}

export function createTestSigner(kind: "row" | "record"): TestSigner & {
  signBallot(code: string, handle: Uint8Array, input: Uint8Array): Buffer;
} {
  if (kind !== "row" && kind !== "record") throw Error("Invalid test key kind");
  return signerFromTestKeys(
    kind,
    generateTestKey(),
    kind === "record" ? generateKeyPairSync("slh-dsa-sha2-192s").privateKey : undefined,
  );
}

export function signerFromTestKeys(
  kind: "row" | "record",
  pair: TestKey,
  third?: KeyObject,
): TestSigner & {
  signBallot(code: string, handle: Uint8Array, input: Uint8Array): Buffer;
} {
  if ((kind === "record") !== !!third) throw Error("Invalid test signing key");
  let publicKey: Uint8Array = testPublicKey(pair);
  if (third) {
    const der = createPublicKey(third).export({ type: "spki", format: "der" });
    // Fixed SHA2-192s SubjectPublicKeyInfo followed by seed and root.
    if (der.subarray(0, -48).toString("hex") !== "3040300b0609608648016503040316033100")
      throw Error("Unexpected test public key encoding");
    publicKey = Buffer.concat([publicKey, der.subarray(-48)]);
  }
  return {
    get publicKey() {
      return Buffer.from(publicKey);
    },
    signBallot(code, handle, input) {
      if (kind !== "row") throw Error("Invalid test signing role");
      return signDeviceBallot(code, handle, publicKey, input, pair);
    },
    sign(rowType, input, scope) {
      return signComposite(kind, rowType, input, pair, scope, third);
    },
  };
}
