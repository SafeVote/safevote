// Ephemeral synthetic keys only. Lean produces the exact signing input and
// verifies the resulting row. This adapter neither authorizes an election
// nor stores private keys, and cannot choose an arbitrary signing context.
import { generateKeyPairSync } from "node:crypto";
import { generateTestKey, testPublicKey } from "./checkpoint.ts";
import { signComposite } from "./composite.ts";

export interface TestSigner {
  readonly publicKey: Buffer;
  /** Supply the independently known definition or election digest for signed rows. */
  sign(rowType: string, input: Uint8Array, scope?: string): Buffer;
}

export function createTestSigner(kind: "row" | "record"): TestSigner {
  if (kind !== "row" && kind !== "record") throw Error("Invalid test key kind");
  const pair = generateTestKey();
  const third = kind === "record" ? generateKeyPairSync("slh-dsa-sha2-192s") : undefined;
  let publicKey = Buffer.from(testPublicKey(pair));
  if (third) {
    const der = third.publicKey.export({ type: "spki", format: "der" });
    // Fixed SHA2-192s SubjectPublicKeyInfo followed by seed and root.
    if (der.subarray(0, -48).toString("hex") !== "3040300b0609608648016503040316033100")
      throw Error("Unexpected test public key encoding");
    publicKey = Buffer.concat([publicKey, der.subarray(-48)]);
  }
  return {
    get publicKey() {
      return Buffer.from(publicKey);
    },
    sign(rowType, input, scope) {
      return signComposite(kind, rowType, input, pair, scope, third?.privateKey);
    },
  };
}
