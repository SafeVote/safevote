// Independent RFC 10073 oracle for fixtures and differential tests only.
// Keep the expected bytes separate from the native signing adapter.
import { createHash, sign, type KeyObject } from "node:crypto";

interface Algorithm {
  label: string;
  ph: "sha256" | "sha512";
  curve: { hash: string };
}

export const rowAlgorithm: Algorithm = {
  label: "COMPSIG-MLDSA65-ECDSA-P384-SHA512",
  ph: "sha512",
  curve: { hash: "sha384" },
};

/** RFC 10073 §3.3, step 3. */
export function representative(
  algorithm: Algorithm,
  message: Uint8Array,
  context: Uint8Array,
): Uint8Array {
  if (context.length > 255) throw Error("Composite context too long");
  return Buffer.concat([
    Buffer.from("CompositeAlgorithmSignatures2025"),
    Buffer.from(algorithm.label),
    Uint8Array.of(context.length),
    context,
    createHash(algorithm.ph).update(message).digest(),
  ]);
}

/** RFC 10073 §3.2. The vector harness also exercises DER. SafeVote uses fixed r ‖ s. */
export function signComposite(
  algorithm: Algorithm,
  lattice: KeyObject,
  curve: KeyObject,
  message: Uint8Array,
  context: Uint8Array,
  der = false,
): Uint8Array {
  const value = representative(algorithm, message, context);
  return Buffer.concat([
    sign(null, value, { key: lattice, context: Buffer.from(algorithm.label) }),
    sign(algorithm.curve.hash, value, { key: curve, dsaEncoding: der ? "der" : "ieee-p1363" }),
  ]);
}
