// Local rehearsal only. The caller pins the reviewer's key independently and consumes the checkpoint ID once.
import { createPublicKey, verify } from "node:crypto";

export function restartStatement(id: Buffer): Buffer {
  if (!Buffer.isBuffer(id) || id.length !== 32) throw Error("restart.signature");
  return Buffer.concat([Buffer.from("safevote/holder-restart/v1\0", "ascii"), id]);
}

export function verifyRestartApproval(id: Buffer, reviewer: Buffer, signature: Buffer): void {
  const message = restartStatement(id);
  if (
    !Buffer.isBuffer(reviewer) ||
    reviewer.length !== 32 ||
    !Buffer.isBuffer(signature) ||
    signature.length !== 64
  )
    throw Error("restart.signature");
  const publicKey = createPublicKey({
    format: "jwk",
    key: { kty: "OKP", crv: "Ed25519", x: reviewer.toString("base64url") },
  });
  if (!verify(null, message, publicKey, signature)) throw Error("restart.signature");
}
