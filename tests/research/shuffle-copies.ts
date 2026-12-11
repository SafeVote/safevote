// Research-only; the bytes here are not a Format 2 proof or signing input.
import { createHash } from "node:crypto";
import { shuffle, shuffleWith, type Row, type Witness } from "../../engine/shuffle.ts";
import { integers as group } from "../../engine/shuffle/integers.ts";
import { item } from "../helpers.ts";
import { bigEndian, fromBigEndian } from "../sig/harness.ts";

type Matrix = readonly Row<bigint>[];
export type Mode = "whole" | "combined";
export interface Statement {
  readonly context: Buffer;
  readonly key: bigint;
  readonly input: Matrix;
  readonly output: Matrix;
}
const rounds = 128;
const domain = Buffer.from("safevote/shadow-research-v1\0");
function u32(n: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}
function digest(label: string, ...fields: Uint8Array[]) {
  const hash = createHash("sha256").update(domain).update(label).update(Buffer.of(0));
  for (const field of fields) hash.update(u32(field.length)).update(field);
  return hash.digest();
}
function matrix(rows: Matrix): Buffer {
  return Buffer.concat(
    rows.flatMap((row) => row.flatMap(([a, b]) => [group.encode(a), group.encode(b)])),
  );
}
function projection(row: Row<bigint>, weights: readonly bigint[]): Row<bigint> {
  let left = group.one,
    right = group.one;
  for (const [i, [a, b]] of row.entries()) {
    const weight = item(weights, i);
    left = group.mul(left, group.exp(a, weight));
    right = group.mul(right, group.exp(b, weight));
  }
  return [[left, right]];
}
function combineWeights(seed: Buffer, width: number): bigint[] {
  return Array.from({ length: width }, (_, i) => {
    for (let j = 0; ; j++) {
      const value = fromBigEndian(digest("weight", seed, u32(i), u32(j)));
      if (value < group.q) return value;
    }
  });
}
function prepare(s: Statement, mode: Mode) {
  const n = s.input.length,
    w = s.input[0]?.length ?? 0;
  if (
    s.context.length !== 32 ||
    n < 1 ||
    n > 8 ||
    w < 1 ||
    w > 8 ||
    s.output.length !== n ||
    s.key === group.one ||
    !group.member(s.key)
  )
    throw Error("invalid statement");
  for (const rows of [s.input, s.output])
    for (const row of rows) {
      if (row.length !== w || !row.every(([a, b]) => group.member(a) && group.member(b)))
        throw Error("invalid rows");
    }
  const scope = digest(
    "statement",
    Buffer.from(mode),
    Buffer.from(group.name),
    s.context,
    group.encode(s.key),
    u32(n),
    u32(w),
    u32(rounds),
    matrix(s.input),
    matrix(s.output),
  );
  const weights = mode === "whole" ? undefined : combineWeights(scope, w);
  const narrow = (rows: Matrix) => (weights ? rows.map((row) => projection(row, weights)) : rows);
  return {
    scope,
    input: narrow(s.input),
    output: narrow(s.output),
    weights,
    n,
    w: weights ? 1 : w,
  };
}
const copyHash = (scope: Buffer, i: number, rows: Matrix) =>
  digest("copy", scope, u32(i), matrix(rows));
const choices = (scope: Buffer, commits: Buffer[]) => {
  const bits = digest("challenge", scope, ...commits);
  return commits.map((_, i) => (bits.readUInt8(i >> 3) >> (7 - (i % 8))) & 1);
};
function wire(w: Witness): Buffer {
  const fields = Array.from(w.permutation, (p, i) =>
    Buffer.concat([u32(p), ...item(w.randomness, i).map((x) => bigEndian(x, 32))]),
  );
  return Buffer.concat(fields);
}

/** Fresh shadow for each bit. No shadow ciphertext matrices occur on the wire:
    the disclosed side and its opening reproduce the digest. */
export function proveCopies(s: Statement, mode: Mode, witness: Witness): Buffer {
  const { scope, input, n, weights } = prepare(s, mode);
  const random = weights
    ? witness.randomness.map((row) => [
        row.reduce((t, v, i) => (t + v * item(weights, i)) % group.q, 0n),
      ])
    : witness.randomness;
  const inverse: number[] = Array.from({ length: n }, () => 0);
  Array.from(witness.permutation).forEach((j, i) => {
    inverse[j] = i;
  });
  const shadows = Array.from({ length: rounds }, (_, i) => {
    const shadow = shuffle(group, s.key, input);
    return { commit: copyHash(scope, i, shadow.rows), left: shadow.witness };
  });
  const bits = choices(
    scope,
    shadows.map((x) => x.commit),
  );
  return Buffer.concat(
    shadows.map(({ commit, left }, i) => {
      if (!item(bits, i)) return Buffer.concat([commit, wire(left)]);
      const permutation = Array.from(left.permutation, (j) => item(inverse, j));
      const randomness = left.randomness.map((row, r) =>
        row.map((x, t) => (x + group.q - item(item(random, item(permutation, r)), t)) % group.q),
      );
      return Buffer.concat([commit, wire({ permutation, randomness })]);
    }),
  );
}

export function verifyCopies(s: Statement, mode: Mode, proof: Buffer): boolean {
  const { scope, input, output, n, w } = prepare(s, mode);
  const stride = 32 + n * (4 + 32 * w);
  if (proof.length !== rounds * stride) return false;
  const commits = Array.from({ length: rounds }, (_, i) =>
    proof.subarray(i * stride, i * stride + 32),
  );
  const bits = choices(scope, commits);
  for (let i = 0; i < rounds; i++) {
    let offset = i * stride + 32;
    const permutation: number[] = [],
      randomness: bigint[][] = [];
    for (let r = 0; r < n; r++) {
      const p = proof.readUInt32BE(offset);
      offset += 4;
      if (p >= n || permutation.includes(p)) return false;
      permutation.push(p);
      const row: bigint[] = [];
      for (let t = 0; t < w; t++) {
        const x = fromBigEndian(proof.subarray(offset, offset + 32));
        offset += 32;
        if (x >= group.q) return false;
        row.push(x);
      }
      randomness.push(row);
    }
    const shadow = shuffleWith(group, s.key, item(bits, i) ? output : input, {
      permutation,
      randomness,
    });
    if (!copyHash(scope, i, shadow).equals(item(commits, i))) return false;
  }
  return true;
}
