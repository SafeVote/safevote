// Ephemeral evidence for the signed row and witnessed log tests. Both
// generators supply public test polynomials and fresh guardian signers.
import assert from "node:assert/strict";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, P, Q, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import type { fixtureKey } from "./sig/composite.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

function bytes(fields: Value[]) {
  const result = encode({ depth: 16, size: 1 << 20 }, fields);
  assert(result.ok);
  return result.bytes;
}
const message = (label: string, fields: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + label + "\0"), bytes(fields)]);
const hash = (label: string, ...fields: Value[]) => sha256(message(label, fields));
const point = (x: bigint) => bigEndian(x, 512);
const scalar = (x: bigint) => bigEndian(((x % Q) + Q) % Q, 32);

function readyBase(code: Uint8Array) {
  const seed = hash("ready-base", code);
  const blocks = Array.from({ length: 17 }, (_, i) => hash("h2g", seed, 0n, BigInt(i)));
  const base = pow(fromBigEndian(Buffer.concat(blocks)) % P, (P - 1n) / Q);
  assert(base > 1n);
  return base;
}

export function readinessRow(
  code: Uint8Array,
  i: bigint,
  secret: bigint,
  nonce: bigint,
  signer: ReturnType<typeof fixtureKey>,
  a: bigint = readyBase(code),
): [Uint8Array, Uint8Array] {
  const context = Buffer.from("sv2/mldsa65-p384/readiness");
  const key = point(pow(G, secret));
  const factor = point(pow(a, secret));
  const commits = [point(pow(G, nonce)), point(pow(a, nonce))];
  const c = fromBigEndian(hash("ready", code, i, key, point(a), factor, commits)) % Q;
  const statement = [i, factor, [scalar(c), scalar(nonce - c * secret)]];
  const input = message("id", [code, "readiness", 1n, statement]);
  const body = bytes([...statement, signer.sign(input, context).sig]);
  return [bytes(["readiness", 1n, 0n, sha256(input), sha256(body), [i]]), body];
}
export function readinessVectors(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (index: bigint) => bigint,
): Uint8Array[] {
  const base = readyBase(code);
  const row = (i: bigint, nonce: bigint, signer: number, secret = polynomial(i), a = base) =>
    readinessRow(code, i, secret, nonce, item(signers, signer), a);
  const pair = [...row(1n, 31n, 0), ...row(2n, 32n, 1)];
  if (signers.length === 2) return pair;
  assert.equal(signers.length, 3);
  return [
    ...pair,
    ...row(3n, 33n, 2),
    ...row(1n, 34n, 0), // Different valid proof by the same guardian.
    ...row(1n, 31n, 1), // Same statement signed by guardian two.
    ...row(1n, 35n, 0, polynomial(2n)), // Right signature, wrong share.
    ...row(1n, 36n, 0, polynomial(1n), G), // Valid equation on the wrong base.
    ...row(0n, 37n, 0),
    ...row(4n, 38n, 2),
  ];
}
