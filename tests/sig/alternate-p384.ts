import assert from "node:assert/strict";
import { curves, fixedOf, rsOfFixed } from "./ecdsa.ts";

/** Produce the other ECDSA signature (r, n − s) on the same test statement.
 * Both registry types place P-384 immediately after ML-DSA-65. */
export function alternateP384(signature: Uint8Array): Buffer {
  assert(
    signature.length === 3405 || signature.length === 19629,
    "invalid registry signature width",
  );
  const curve = curves.find((c) => c.name === "p384");
  assert(curve);
  const start = 3309;
  const [r, s] = rsOfFixed(curve, signature.subarray(start, start + 2 * curve.field));
  assert(r > 0n && r < curve.n && s > 0n && s < curve.n, "invalid P-384 signature scalar");
  const result = Buffer.from(signature);
  result.set(fixedOf(curve, r, curve.n - s), start);
  return result;
}
