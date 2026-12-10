// Synthetic composite signing is restricted to the Node test harness.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as log from "../reference/log.ts";
import { recordSigner } from "../sig/composite.ts";
import { hex } from "./answer.ts";

const utf8 = (s: string): log.Bytes => new TextEncoder().encode(s);

// Use the signature suite's independent RFC 10073 signer. Derive the key ID
// directly from the specification, without asking the verifier for it.
const tag = Buffer.concat([Uint8Array.of(255), utf8("sv2/subtree/v1/mldsa65-p384\0")]);
export const checkpointContext: string = "sv2/mldsa65-p384/checkpoint";
export function makeComposite(
  head: log.Bytes,
  time: number,
  name: string,
  signTest: ReturnType<typeof recordSigner> = recordSigner(),
  context: string = checkpointContext,
  over: string = name,
): { line: log.NoteLine; pk: string } {
  const msg = log.signedMessage("subtree/v1", over, time, head);
  const { pk, sig } = signTest(msg, utf8(context));
  const stamp = Buffer.alloc(8);
  stamp.writeBigUInt64BE(BigInt(time));
  const id = new Uint8Array(
    createHash("sha256")
      .update(utf8(name + "\n"))
      .update(tag)
      .update(pk)
      .digest()
      .subarray(0, 4),
  );
  const line: log.NoteLine = { name, id, signature: new Uint8Array(Buffer.concat([stamp, sig])) };
  assert.equal(pk.length, 2049);
  assert.equal(line.signature.length, 3413);
  return { line, pk: hex(pk) };
}
