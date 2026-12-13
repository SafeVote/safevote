// Independent ceremony-commit row vectors for both registered group encodings.
import assert from "node:assert/strict";
import { createECDH, createHash } from "node:crypto";
import type { Context } from "./curve-row-context.ts";
import { item } from "./helpers.ts";
import { G, pow, Q } from "./reference/group.ts";
import { cbor } from "./results-export-fixture.ts";
import { curves } from "./sig/ecdsa.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

function curvePoint(scalar: bigint): Buffer {
  const group = createECDH("secp384r1");
  group.setPrivateKey(bigEndian(scalar, 48));
  return group.getPublicKey(undefined, "compressed");
}

export function guardianCommit(c: Context): void {
  const p384 = curves.find((curve) => curve.name === "p384");
  assert(p384);
  const q = c.curve ? p384.n : Q;
  const scalar = (value: bigint) => bigEndian(((value % q) + q) % q, c.curve ? 48 : 32);
  const point = c.curve ? curvePoint : (value: bigint) => bigEndian(pow(G, value), 512);
  const coefficients = [3n, 5n];
  const masks = [41n, 51n];
  const commitments = coefficients.map(point);
  // The commitment transcript binds these opaque test transport bytes in order.
  const transport = Buffer.alloc(1665, 161);
  const transcript = cbor([c.hd, 1n, commitments, transport, masks.map(point)]);
  const challenge =
    fromBigEndian(
      createHash(c.curve ? "sha512" : "sha256")
        .update("sv2/guardian\0")
        .update(transcript)
        .digest(),
    ) % q;
  const responses = coefficients.map((a, i) => item(masks, i) - challenge * a);
  for (const damaged of [false, true]) {
    const label = damaged ? "ceremony-commit-damaged-proof" : "ceremony-commit";
    const proof = [
      scalar(challenge),
      responses.map((v, i) => scalar(v + (damaged && i === 0 ? 1n : 0n))),
    ];
    const statement = [1n, commitments, transport, proof];
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([c.hd, "ceremony-commit", 1n, statement]),
    ]);
    const signature = c.guardian.sign(message, Buffer.from("sv2/mldsa65-p384/ceremony-commit")).sig;
    c.row("ceremony-commit", true, statement, [1n], [...statement, signature], label);
  }
}
