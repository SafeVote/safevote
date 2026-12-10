// Ephemeral synthetic keys only. Lean produces the exact signing input and
// verifies the resulting row. This adapter neither authorizes an election
// nor stores private keys, and cannot choose an arbitrary signing context.
import { generateKeyPairSync, sign } from "node:crypto";
import { generateTestKey, testPublicKey } from "./checkpoint.ts";
import { representative, rowAlgorithm, signComposite } from "./composite.ts";

export interface TestSigner {
  readonly publicKey: Buffer;
  sign(rowType: string, input: Uint8Array, electionCode?: string): Buffer;
}

const row = new Set([
  "ceremony-commit",
  "ceremony-share",
  "ballot-header",
  "roll-amend",
  "decision",
]);
const record = new Set(["ceremony-final", "lock", "definition-amend", "close-row", "count-row"]);
const thirdContext = "mldsa65-p384-slh192s";
// The fixed prefix is sv2/id NUL, a four-item array and a 32-byte scope.
const prefix = Buffer.from("sv2/id\0\x84\x58\x20", "latin1");

function signingInput(type: string, input: Uint8Array): Buffer {
  if (!(input instanceof Uint8Array) || input.length > 16 * 1024 * 1024)
    throw Error("Invalid test signing input");
  const bytes = Buffer.from(input);
  // Each permitted type is a short ASCII text string followed by version 1.
  // Leave the statement opaque. Only Lean interprets its contents.
  const tag = Buffer.concat([Buffer.of(0x60 + type.length), Buffer.from(type), Buffer.of(1)]);
  const at = prefix.length + 32;
  if (
    !bytes.subarray(0, prefix.length).equals(prefix) ||
    !bytes.subarray(at, at + tag.length).equals(tag) ||
    ((bytes.at(at + tag.length) ?? 0) & 0xe0) !== 0x80
  )
    throw Error("Invalid test signing input");
  return bytes;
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
  const allowed = third ? record : row;
  return {
    get publicKey() {
      return Buffer.from(publicKey);
    },
    sign(rowType, input, electionCode) {
      // Enrollment has its own composite context, never a log-row context.
      // The isolated voter first checks the message and its own slot in Lean.
      if (rowType === "enrollment" && !third && electionCode === undefined) {
        if (!(input instanceof Uint8Array) || !input.length || input.length > 8500)
          throw Error("Invalid test signing input");
        return Buffer.from(
          signComposite(
            rowAlgorithm,
            pair.mlDsa,
            pair.p384,
            Buffer.from(input),
            Buffer.from("sv2/mldsa65-p384/test-enrollment"),
          ),
        );
      }
      if (!allowed.has(rowType)) throw Error("Invalid test signing role");
      const message = signingInput(rowType, input);
      if (
        electionCode !== undefined &&
        message.subarray(prefix.length, prefix.length + 32).toString("hex") !== electionCode
      )
        throw Error("Invalid test signing input");
      const context = Buffer.from("sv2/" + (third ? thirdContext : "mldsa65-p384") + "/" + rowType);
      const two = signComposite(rowAlgorithm, pair.mlDsa, pair.p384, message, context);
      if (!third) return Buffer.from(two);
      const last = sign(null, representative(rowAlgorithm, message, context), {
        key: third.privateKey,
        context: Buffer.from(thirdContext),
      });
      return Buffer.concat([two, last]);
    },
  };
}
