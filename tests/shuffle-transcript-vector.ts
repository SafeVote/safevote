// Deterministic, public witnesses for one 3-by-2 integer-suite shuffle.
// Running this file writes the independent CBOR transcript for Lean's verifier.
import assert from "node:assert/strict";
import { createHash, type Hash } from "node:crypto";
import {
  commitmentsOf,
  pedersenOver,
  shuffleWith,
  type Commitments,
  type Row,
  type ShuffleProof,
} from "../engine/shuffle.ts";
import { integers } from "../engine/shuffle/integers.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, P, Q, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

function enc(value: Value, size = 8 << 20): Uint8Array {
  const encoded = encode({ depth: 16, size }, value);
  assert(encoded.ok);
  return encoded.bytes;
}
function hash(label: string, ...fields: Value[]) {
  return sha256(Buffer.concat([Buffer.from("sv2/" + label + "\0"), enc(fields)]));
}
const h2s = (label: string, ...fields: Value[]) => fromBigEndian(hash(label, ...fields)) % Q;
function h2g(seed: Uint8Array) {
  for (let attempt = 0n; ; attempt++) {
    const wide = Buffer.concat(
      Array.from({ length: 17 }, (_, i) => hash("h2g", seed, attempt, BigInt(i))),
    );
    const element = pow(fromBigEndian(wide) % P, (P - 1n) / Q);
    if (element !== 1n) {
      assert(integers.member(element));
      return element;
    }
  }
}

// The array header has the same shortest length argument as a CBOR uint.
export function arrayHeader(length: number): Uint8Array {
  const header = enc(BigInt(length));
  header[0] = (header[0] ?? 0) | 0x80;
  return header;
}

export function generatorAt(context: readonly Value[], index: number): bigint {
  return h2g(hash("mix-generator", ...context, BigInt(index)));
}

function hashArray<T>(hashes: readonly Hash[], values: readonly T[], write: (v: T) => Value): void {
  const header = arrayHeader(values.length);
  for (const digest of hashes) digest.update(header);
  for (const value of values) {
    const bytes = enc(write(value));
    for (const digest of hashes) digest.update(bytes);
  }
}

const reduce = (v: bigint) => ((v % Q) + Q) % Q;
const multiply = (a: bigint, b: bigint) => (a * b) % P;
const dot = (left: readonly bigint[], right: readonly bigint[]) =>
  reduce(left.reduce((sum, x, i) => sum + x * item(right, i), 0n));
const productOfPowers = (bases: readonly bigint[], exponents: readonly bigint[]) =>
  bases.reduce((result, base, i) => multiply(result, pow(base, item(exponents, i))), 1n);
const point = (v: bigint) => bigEndian(v, 512);
const scalar = (v: bigint) => bigEndian(v, 32);
export const encodeRows = (rows: readonly Row<bigint>[]): Uint8Array[][][] =>
  rows.map((row) => row.map((pair) => pair.map(point)));
// Labels separate deterministic test masks, reencryption nonces and blindings.
type StageContext = {
  code: Uint8Array;
  canvassRoot: Uint8Array;
  unit: Uint8Array;
  stage: bigint;
  mixer: bigint;
  input: Uint8Array;
};

export function shuffleInputs(key: bigint): Row<bigint>[] {
  return [0, 1, 2].map((i) =>
    [0, 1].map((j) => {
      const nonce = h2s("test-shuffle-mask", "encrypt", BigInt(i), BigInt(j));
      const mark = j === 0 ? 1n : BigInt(65 + i) * 256n;
      return [pow(G, nonce), multiply(pow(key, nonce), pow(G, mark))];
    }),
  );
}

export async function shuffleVector(
  { code, canvassRoot, unit, stage, mixer, input }: StageContext,
  key: bigint,
  inputs: readonly Row<bigint>[],
  maskScope: readonly Value[],
  completed?: (phase: "generators" | "mix" | "prove" | "oracle-check") => void,
  provideBases?: (context: readonly Value[], count: number) => Promise<bigint[]>,
): Promise<{
  outputs: Row<bigint>[];
  proofBytes: Uint8Array;
  bases: bigint[];
  batch: bigint[];
  challenge: bigint;
}> {
  const coin = (kind: string, ...indices: number[]) =>
    h2s("test-shuffle-mask", ...maskScope, kind, ...indices.map(BigInt));
  const context = [code, canvassRoot, unit, stage, mixer];
  const cols = item(inputs, 0).map((_, i) => i);
  assert(cols.length > 0 && inputs.every((row) => row.length === cols.length));
  const order = inputs.map((_, i) => (i + inputs.length - 1) % inputs.length);
  const count = order.length + 1;
  const bases = provideBases
    ? await provideBases(context, count)
    : Array.from({ length: count }, (_, i) => generatorAt(context, i));
  assert.equal(bases.length, count);
  completed?.("generators");
  const randomness = order.map((_, i) => cols.map((j) => coin("reencrypt", i, j)));
  const group = { ...integers, challengeBits: 256 };
  const outputs = shuffleWith(group, key, inputs, { permutation: order, randomness });
  completed?.("mix");
  // Write S directly to both transcript hashes. At county scale it contains
  // over 120 MiB, but only one encoded row is needed at any time.
  const batchHash = createHash("sha256").update("sv2/mix-batch\0").update(arrayHeader(3));
  const mixHash = createHash("sha256").update("sv2/mix\0").update(arrayHeader(4));
  const hashes = [batchHash, mixHash];
  for (const digest of hashes) {
    digest.update(arrayHeader(11));
    for (const field of [...context, input, "tw-rows", point(key)]) digest.update(enc(field));
  }
  hashArray(hashes, bases, point);
  const encodeRow = (row: Row<bigint>) => row.map((pair) => pair.map(point));
  hashArray(hashes, inputs, encodeRow);
  hashArray(hashes, outputs, encodeRow);
  const r = order.map((_, j) => coin("commit-permutation", j));
  const permutation = order.map((_, j) =>
    multiply(pow(G, item(r, j)), item(bases, 1 + ((j + 1) % order.length))),
  );
  hashArray(hashes, permutation, point);
  const batch = order.map(
    (_, j) =>
      fromBigEndian(
        batchHash
          .copy()
          .update(enc(BigInt(j)))
          .digest(),
      ) % Q,
  );
  const permuted = order.map((j) => item(batch, j));
  const links = order.map((_, i) => coin("chain", i));
  const chain: bigint[] = [];
  let productBlind = 0n;
  for (const [i, factor] of permuted.entries()) {
    productBlind = reduce(item(links, i) + factor * productBlind);
    const previous = i === 0 ? item(bases, 0) : item(chain, i - 1);
    chain.push(multiply(pow(G, item(links, i)), pow(previous, factor)));
  }

  const wSum = coin("sum"),
    wProduct = coin("product"),
    wWeighted = coin("weighted");
  const wColumns = cols.map((j) => coin("column", j)),
    wLinks = order.map((_, i) => coin("link", i)),
    wPermuted = order.map((_, i) => coin("permuted", i));
  function componentPower(j: number, component: 0 | 1) {
    return productOfPowers(
      outputs.map((row) => item(row, j)[component]),
      wPermuted,
    );
  }
  const commitments: Commitments<bigint, bigint> = {
    t1: pow(G, wSum),
    t2: pow(G, wProduct),
    t3: multiply(pow(G, wWeighted), productOfPowers(bases.slice(1), wPermuted)),
    t4: wColumns.map((mask, j) => [
      multiply(pow(G, mask), componentPower(j, 0)),
      multiply(pow(key, mask), componentPower(j, 1)),
    ]),
    links: wLinks.map((mask, i) =>
      multiply(
        pow(G, mask),
        pow(i === 0 ? item(bases, 0) : item(chain, i - 1), item(wPermuted, i)),
      ),
    ),
  };
  hashArray([mixHash], chain, point);
  mixHash.update(arrayHeader(5));
  for (const value of [commitments.t1, commitments.t2, commitments.t3])
    mixHash.update(enc(point(value)));
  hashArray([mixHash], commitments.t4, (pair) => pair.map(point));
  hashArray([mixHash], commitments.links, point);
  const challenge = fromBigEndian(mixHash.digest()) % Q;
  const respond = (mask: bigint, secret: bigint) => reduce(mask - challenge * secret);
  const proof: ShuffleProof<bigint> = {
    permutation,
    chain,
    challenge,
    sum: respond(
      wSum,
      r.reduce((sum, v) => sum + v, 0n),
    ),
    product: respond(wProduct, productBlind),
    weighted: respond(wWeighted, dot(r, batch)),
    columns: wColumns.map((mask, j) =>
      respond(
        mask,
        -dot(
          randomness.map((row) => item(row, j)),
          permuted,
        ),
      ),
    ),
    links: wLinks.map((mask, i) => respond(mask, item(links, i))),
    permuted: wPermuted.map((mask, i) => respond(mask, item(permuted, i))),
  };
  // Independently rebuild each commitment from the public proof and responses
  // using the research verifier's equations, without its older hash transcript.
  const proofBytes = enc(
    [
      permutation.map(point),
      chain.map(point),
      scalar(challenge),
      scalar(proof.sum),
      scalar(proof.product),
      scalar(proof.weighted),
      proof.columns.map(scalar),
      proof.links.map(scalar),
      proof.permuted.map(scalar),
    ],
    64 << 20,
  );
  completed?.("prove");
  const mix = { group, key, context: code, commitment: await pedersenOver(group, code, bases) };
  assert.deepEqual(commitmentsOf(mix, inputs, outputs, proof, batch), commitments);
  completed?.("oracle-check");
  return { outputs, proofBytes, bases, batch, challenge };
}

if (import.meta.main) {
  const code = Buffer.alloc(32, 1),
    canvassRoot = Buffer.alloc(32, 2),
    unit = Buffer.alloc(32, 3),
    input = Buffer.alloc(32, 4);
  const key = pow(G, 19n);
  const inputs = shuffleInputs(key);
  const { outputs, proofBytes, bases, batch, challenge } = await shuffleVector(
    { code, canvassRoot, unit, stage: 0n, mixer: 1n, input },
    key,
    inputs,
    [],
  );
  for (const field of [
    code,
    canvassRoot,
    unit,
    input,
    point(key),
    enc(encodeRows(inputs)),
    enc(encodeRows(outputs)),
    proofBytes,
    enc(bases.map(point)),
    enc(batch.map(scalar)),
    scalar(challenge),
  ])
    console.log(Buffer.from(field).toString("base64"));
}
