// Independent commitment fixtures. All points have known discrete logarithms,
// so scalar arithmetic modulo q gives a second oracle for the research code.
import assert from "node:assert/strict";
import { commitmentsOf, pedersenOver, type ShuffleProof } from "../engine/shuffle.ts";
import { integers } from "../engine/shuffle/integers.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, Q, pow } from "./reference/group.ts";
import { bigEndian } from "./sig/harness.ts";

type Pair = readonly [bigint, bigint];
const mod = (n: bigint) => ((n % Q) + Q) % Q;
const point = (log: bigint) => pow(G, mod(log));
const encoded = (x: bigint) => bigEndian(x, 512);
const scalar = (x: bigint) => bigEndian(x, 32);
const sum = (xs: readonly bigint[]) => xs.reduce((x, y) => x + y, 0n);
const dot = (xs: readonly bigint[], ys: readonly bigint[]) =>
  sum(xs.map((x, i) => x * item(ys, i)));
const field = (xs: readonly bigint[]) => xs.map(point);
const wireMatrix = (rows: readonly (readonly Pair[])[]) =>
  rows.map((row) => row.map(([a, b]) => [encoded(point(a)), encoded(point(b))]));
const points = (rows: readonly (readonly Pair[])[]) =>
  rows.map((row) => row.map(([a, b]): Pair => [point(a), point(b)]));

function range<T>(count: number, f: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, i) => f(i));
}

// challengeBits only controls the public batch scan in commitmentsOf. The integer
// draft uses the entire 32-byte scalar from its transcript, including the high bit.
const group = { ...integers, challengeBits: 256 };
for (const [n, w, zeroBatch, zeroChallenge] of [
  [3, 2, false, false],
  [1, 1, true, false],
  [2, 3, false, true],
] as const) {
  const input = range(n, (i) =>
    range(w, (j): Pair => [BigInt(2 + 13 * i + 3 * j), BigInt(7 + 5 * i + 17 * j)]),
  );
  const output = range(n, (i) =>
    range(w, (j): Pair => [BigInt(11 + 3 * i + 19 * j), BigInt(23 + 17 * i + 7 * j)]),
  );
  const hs = range(n + 1, (i) => BigInt(31 + i * 3));
  const c = range(n, (i) => BigInt(41 + i * 7));
  const d = range(n, (i) => BigInt(59 + i * 5));
  const u = range(n, (i) => (zeroBatch ? 0n : Q - ((1n << BigInt(160 + 11 * i)) + 13n)));
  const s = range(n, (i) => (i === 1 ? 0n : Q - ((1n << BigInt(141 + i)) + 9n)));
  const l = range(n, (i) => (1n << BigInt(203 + i)) + 73n);
  const columns = range(w, (i) => Q - BigInt(83 + i * 13));
  const e = zeroChallenge ? 0n : Q - 3n;
  const key = 29n;
  const proof: ShuffleProof<bigint> = {
    permutation: field(c),
    chain: field(d),
    challenge: e,
    sum: Q - 5n,
    product: Q - 7n,
    weighted: Q - 11n,
    columns,
    links: l,
    permuted: s,
  };
  const scheme = await pedersenOver(group, new Uint8Array(32), field(hs));
  const actual = commitmentsOf(
    { group, commitment: scheme, key: point(key), context: new Uint8Array(32) },
    points(input),
    points(output),
    proof,
    u,
  );
  const logs4 = Array.from({ length: w }, (_, j) =>
    ([0, 1] as const).map(
      (side) =>
        dot(
          input.map((row) => item(row, j)[side]),
          u,
        ) *
          e +
        (side === 0 ? 1n : key) * item(columns, j) +
        dot(
          output.map((row) => item(row, j)[side]),
          s,
        ),
    ),
  );
  const expected = {
    t1: point((sum(c) - sum(hs.slice(1))) * e + proof.sum),
    t2: point(
      (item(d, n - 1) - item(hs, 0) * u.reduce((x, y) => mod(x * y), 1n)) * e + proof.product,
    ),
    t3: point(dot(c, u) * e + proof.weighted + dot(hs.slice(1), s)),
    t4: logs4.map(field),
    links: d.map((here, i) =>
      point(here * e + (i === 0 ? item(hs, 0) : item(d, i - 1)) * item(s, i) + item(l, i)),
    ),
  };
  assert.deepEqual(actual, expected);
  const body: Value = [
    proof.permutation.map(encoded),
    proof.chain.map(encoded),
    scalar(e),
    scalar(proof.sum),
    scalar(proof.product),
    scalar(proof.weighted),
    columns.map(scalar),
    l.map(scalar),
    s.map(scalar),
  ];
  const vector: Value = [
    wireMatrix(input),
    wireMatrix(output),
    encoded(point(key)),
    field(hs).map(encoded),
    body,
    u.map(scalar),
    [
      encoded(expected.t1),
      encoded(expected.t2),
      encoded(expected.t3),
      expected.t4.map((pair) => pair.map(encoded)),
      expected.links.map(encoded),
    ],
  ];
  const result = encode({ size: 1 << 20, depth: 16 }, vector);
  assert(result.ok);
  console.log(Buffer.from(result.bytes).toString("base64"));
}
