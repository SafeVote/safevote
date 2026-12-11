/* The verifiable shuffle: honest shuffles verify, every deviation is refused, and the proof is
   worth exactly as much as the binding of its commitments. Synthetic ballots only. */
import assert from "node:assert/strict";
import { P, Q, pow } from "./reference/group.ts";
import { bigEndian } from "./sig/harness.ts";
import { integers } from "../engine/shuffle/integers.ts";
import {
  argue,
  encodeProof,
  generators,
  hash,
  listDigest,
  listMembers,
  mixStage,
  pedersen,
  pedersenOver,
  proveShuffle,
  rowDigest,
  shuffle,
  shuffleWith,
  verifyMix,
  verifyShuffle,
} from "../engine/shuffle.ts";
import type {
  Bytes,
  Ciphertext,
  Commitment,
  Group,
  Mix,
  Row,
  ShuffleProof,
  ShuffleRefusal,
  Stage,
  Witness,
} from "../engine/shuffle.ts";

const text = new TextEncoder();
const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const natural = (bytes: Uint8Array): bigint => BigInt("0x0" + hex(bytes));
const below = (q: bigint): bigint => natural(crypto.getRandomValues(new Uint8Array(96))) % q;
function item<T>(items: ArrayLike<T>, i: number): T {
  const found = items[i];
  assert(found !== undefined, "expected an item at " + i);
  return found;
}
function word(n: number): Bytes {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, n);
  return bytes;
}
/** The numbers from 0 to n - 1. */
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
/** A copy of `items` with the item at `i` replaced. */
const put = <T>(items: readonly T[], i: number, value: T): T[] => items.with(i, value);

/** The integers modulo a prime under addition. It is a group of prime order in which every
    discrete logarithm is known: the logarithm of x to the base g = 1 is x itself. The algebra
    of the argument is the same as in any other group, at a width of our choosing.

    With a cofactor the group is the multiples of the cofactor among the integers modulo
    cofactor · q, and that larger group is cheap to recognise, as the residues modulo p are for
    the integer group. */
function additive(name: string, q: bigint, challengeBits: number, cofactor = 1n): Group<bigint> {
  const modulus = cofactor * q;
  const bytes = Math.ceil(modulus.toString(2).length / 8);
  const inside = (a: bigint): boolean => a >= 0n && a < modulus;
  return {
    name,
    q,
    challengeBits,
    bytes,
    one: 0n,
    g: cofactor,
    mul: (a, b) => (a + b) % modulus,
    exp: (a, n) => (a * n) % modulus,
    equal: (a, b) => a === b,
    member: (a) => inside(a) && a % cofactor === 0n,
    ...(cofactor === 1n ? {} : { inside }),
    encode: (a) =>
      Uint8Array.from(
        a
          .toString(16)
          .padStart(2 * bytes, "0")
          .match(/../g) ?? [],
        (pair) => Number.parseInt(pair, 16),
      ),
    async hash(seed) {
      const parts: Bytes[] = [];
      for (let j = 0; j * 32 < bytes + 16; j++)
        parts.push(await hash("test/element", seed, word(j)));
      return cofactor * (1n + (natural(Buffer.concat(parts)) % (q - 1n)));
    },
  };
}
// Two Mersenne primes: scalars of 16 and of 66 bytes, challenges of 64 and of 300 bits.
const narrow = additive("test-additive-127", 2n ** 127n - 1n, 64);
const wide = additive("test-additive-521", 2n ** 521n - 1n, 300);
// A group of index 6 in a larger one, so that its long lists are tested as a whole.
const nested = additive("test-additive-nested", 2n ** 127n - 1n, 64, 6n);

interface Election<E> {
  readonly mix: Mix<E, E>;
  readonly secret: bigint;
}
async function election<E>(group: Group<E>, size: number, label = "test"): Promise<Election<E>> {
  const secret = 1n + below(group.q - 1n);
  const context = await hash("test/context", text.encode(label));
  return {
    mix: {
      group,
      commitment: await pedersen(group, context, size),
      key: group.exp(group.g, secret),
      context,
    },
    secret,
  };
}
const encrypt = <E>(group: Group<E>, key: E, mark: bigint, r = below(group.q)): Ciphertext<E> => [
  group.exp(group.g, r),
  group.mul(group.exp(key, r), group.exp(group.g, mark)),
];
/** `n` ballots of `width` ciphertexts. Ballot i marks g^(1 + i·width + k) in column k. */
const ballots = <E>(group: Group<E>, key: E, n: number, width: number): Row<E>[] =>
  range(n).map((i) => range(width).map((k) => encrypt(group, key, BigInt(1 + i * width + k))));
/** Each row's messages, as one string per row. */
const decrypt = <E>(group: Group<E>, secret: bigint, rows: readonly Row<E>[]): string[] =>
  rows.map((row) =>
    row.map(([a, b]) => hex(group.encode(group.mul(b, group.exp(a, group.q - secret))))).join(" "),
  );
const sorted = (items: readonly string[]): string[] => items.toSorted();
/** The product of the messages of each column. */
function columnProducts<E>(group: Group<E>, secret: bigint, rows: readonly Row<E>[]): string[] {
  const products = item(rows, 0).map(() => group.one);
  for (const row of rows)
    for (const [k, [a, b]] of row.entries())
      products[k] = group.mul(item(products, k), group.mul(b, group.exp(a, group.q - secret)));
  return products.map((x) => hex(group.encode(x)));
}

const accepted = { ok: true };
const refused = (refusal: ShuffleRefusal): unknown => ({ ok: false, refusal });

/* Honest shuffles. */

async function honest<E>(group: Group<E>, n: number, width: number): Promise<void> {
  const { mix, secret } = await election(group, n);
  const input = ballots(group, mix.key, n, width);
  const { rows, witness } = shuffle(group, mix.key, input);
  const proof = await proveShuffle(mix, 1, input, rows, witness);
  assert.deepEqual(await verifyShuffle(mix, 1, input, rows, proof), accepted, `${n} by ${width}`);
  // The output holds the input's ballots, each whole, in the witness's order.
  const before = decrypt(group, secret, input);
  const after = decrypt(group, secret, rows);
  assert.deepEqual(
    after,
    Array.from(witness.permutation, (j) => item(before, j)),
  );
  assert.deepEqual(sorted(after), sorted(before));
  assert.deepEqual(columnProducts(group, secret, rows), columnProducts(group, secret, input));
  // Nothing of the input survives in the output as it was.
  const elements = new Set(input.flat(2).map((x) => hex(group.encode(x))));
  assert(rows.flat(2).every((x) => !elements.has(hex(group.encode(x)))));
  // The proof has the size the specification gives.
  const scalar = Math.ceil(group.q.toString(2).length / 8);
  assert.equal(encodeProof(mix, proof).length, 2 * n * group.bytes + (4 + width + 2 * n) * scalar);
  assert(proof.challenge < 2n ** BigInt(group.challengeBits));
}

for (const [n, width] of [
  [1, 1],
  [2, 1],
  [3, 2],
  [5, 3],
  [8, 1],
  [64, 5],
] as const) {
  await honest(narrow, n, width);
  await honest(wide, n, width);
}
await honest(nested, 3, 2);
await honest(nested, 150, 1);
await honest(nested, 40, 7);
await honest(integers, 2, 1);
await honest(integers, 4, 3);

{
  // Challenges wider than one digest are really that wide.
  const { mix } = await election(wide, 16);
  const input = ballots(wide, mix.key, 16, 1);
  const { proof } = await mixStage(mix, 1, input);
  assert(proof.challenge.toString(2).length > 256);
}

{
  // `shuffleWith` does what its witness says, and the public key uses 512-byte big-endian encoding.
  const group = integers;
  const { mix, secret } = await election(group, 3);
  const input = ballots(group, mix.key, 3, 2);
  const witness: Witness = {
    permutation: [2, 0, 1],
    randomness: [
      [5n, 6n],
      [7n, 8n],
      [9n, 10n],
    ],
  };
  const rows = shuffleWith(group, mix.key, input, witness);
  for (const [i, row] of rows.entries())
    for (const [k, [a, b]] of row.entries()) {
      const [a0, b0] = item(item(input, item(witness.permutation, i)), k);
      const r = item(item(witness.randomness, i), k);
      assert.equal(a, group.mul(a0, group.exp(group.g, r)));
      assert.equal(b, group.mul(b0, group.exp(mix.key, r)));
    }
  const proof = await proveShuffle(mix, 1, input, rows, witness);
  assert.deepEqual(await verifyShuffle(mix, 1, input, rows, proof), accepted);
  assert.deepEqual(sorted(decrypt(group, secret, rows)), sorted(decrypt(group, secret, input)));
  assert.equal(hex(group.encode(mix.key)), hex(bigEndian(mix.key, 512)));
  // A witness that is not a permutation, or that tells of another shuffle, proves nothing.
  await assert.rejects(
    proveShuffle(mix, 1, input, rows, { ...witness, permutation: [2, 0, 0] }),
    /shuffle-witness/,
  );
  const untrue = await proveShuffle(mix, 1, input, rows, { ...witness, permutation: [0, 1, 2] });
  assert.deepEqual(await verifyShuffle(mix, 1, input, rows, untrue), refused("shuffle-proof"));
  const misblinded = await proveShuffle(mix, 1, input, rows, {
    ...witness,
    randomness: put(witness.randomness, 1, [7n, 9n]),
  });
  assert.deepEqual(await verifyShuffle(mix, 1, input, rows, misblinded), refused("shuffle-proof"));
}

/* Every deviation is refused. */

interface Case<E> {
  readonly mix: Mix<E, E>;
  readonly secret: bigint;
  readonly input: readonly Row<E>[];
  readonly rows: readonly Row<E>[];
  readonly proof: ShuffleProof<E>;
  /** A value of the element type that is not in the group. */
  readonly outsider: E;
  /** Whether to alter every response or only the first and last of each kind. */
  readonly exhaustive: boolean;
}

async function deviations<E>(c: Case<E>): Promise<number> {
  const { mix, input, rows, proof, outsider } = c;
  const { group, commitment: com } = mix;
  const q = group.q;
  const n = input.length;
  let count = 0;
  const verdict = (
    changed: {
      mix?: Mix<E, E>;
      stage?: number;
      input?: readonly Row<E>[];
      rows?: readonly Row<E>[];
      proof?: Partial<ShuffleProof<E>>;
    },
    expected: ShuffleRefusal,
    name: string,
  ): Promise<void> => {
    count++;
    return verifyShuffle(
      changed.mix ?? mix,
      changed.stage ?? 1,
      changed.input ?? input,
      changed.rows ?? rows,
      { ...proof, ...changed.proof },
    ).then((v) => assert.deepEqual(v, refused(expected), name));
  };
  const bump = (x: E): E => group.mul(x, group.g);
  const first = (row: Row<E>, change: (ct: Ciphertext<E>) => Ciphertext<E>): Row<E> =>
    put(row, 0, change(item(row, 0)));
  const row0 = item(rows, 0);
  const fresh = (): Row<E> => row0.map(() => encrypt(group, mix.key, 7n));
  const again = (row: Row<E>): Row<E> =>
    row.map(([a, b]): Ciphertext<E> => {
      const r = below(q);
      return [group.mul(a, group.exp(group.g, r)), group.mul(b, group.exp(mix.key, r))];
    });

  // An output that is not a permutation of the input.
  await verdict({ rows: put(rows, 0, fresh()) }, "shuffle-proof", "a replaced row");
  await verdict(
    { rows: put(rows, 0, again(item(rows, n - 1))) },
    "shuffle-proof",
    "a repeated row",
  );
  await verdict({ rows: put(rows, 0, item(input, 0)) }, "shuffle-proof", "an input row copied");
  await verdict(
    {
      rows: put(
        rows,
        0,
        first(row0, ([a, b]) => [a, bump(b)]),
      ),
    },
    "shuffle-proof",
    "a changed message",
  );
  await verdict(
    {
      rows: put(
        rows,
        0,
        first(row0, ([a, b]) => [bump(a), b]),
      ),
    },
    "shuffle-proof",
    "a changed pad",
  );
  await verdict(
    {
      rows: put(
        rows,
        n - 1,
        first(item(rows, n - 1), ([a, b]) => [b, a]),
      ),
    },
    "shuffle-proof",
    "parts exchanged",
  );
  if (n > 1) {
    const exchanged = put(put(rows, 0, item(rows, 1)), 1, row0);
    await verdict({ rows: exchanged }, "shuffle-proof", "two output rows exchanged");
    const moved = put(put(input, 0, item(input, 1)), 1, item(input, 0));
    await verdict({ input: moved }, "shuffle-proof", "two input rows exchanged");
  }
  if (row0.length > 1) {
    const turned = put(put(row0, 0, item(row0, 1)), 1, item(row0, 0));
    await verdict({ rows: put(rows, 0, turned) }, "shuffle-proof", "two columns exchanged");
  }
  // The proof is for this input list, this key, this stage, this context and this key of the
  // commitment scheme, and for no other.
  await verdict(
    { input: put(input, 0, again(item(input, 0))) },
    "shuffle-proof",
    "another input list",
  );
  await verdict({ input: rows, rows: input }, "shuffle-proof", "the lists exchanged");
  await verdict({ mix: { ...mix, key: bump(mix.key) } }, "shuffle-proof", "another key");
  await verdict({ stage: 2 }, "shuffle-proof", "another stage");
  await verdict(
    { mix: { ...mix, context: text.encode("another election") } },
    "shuffle-proof",
    "another context",
  );
  const other = await pedersen(group, text.encode("another seed"), n);
  await verdict({ mix: { ...mix, commitment: other } }, "shuffle-proof", "another commitment key");
  await verdict(
    { mix: { ...mix, group: { ...group, name: group.name + "-2" } } },
    "shuffle-proof",
    "another group name",
  );
  // Each number of the proof.
  await verdict({ proof: { challenge: proof.challenge ^ 1n } }, "shuffle-proof", "the challenge");
  const next = (s: bigint): bigint => (s + 1n) % q;
  for (const name of ["sum", "product", "weighted"] as const)
    await verdict({ proof: { [name]: next(proof[name]) } }, "shuffle-proof", name);
  for (const name of ["columns", "links", "permuted"] as const) {
    const list = proof[name];
    const places = c.exhaustive ? [...list.keys()] : [...new Set([0, list.length - 1])];
    for (const i of places)
      await verdict(
        { proof: { [name]: put(list, i, next(item(list, i))) } },
        "shuffle-proof",
        `${name} ${i}`,
      );
    await verdict(
      { proof: { [name]: put(list, 0, item(list, 0) + q) } },
      "shuffle-range",
      `${name} too large`,
    );
    await verdict({ proof: { [name]: put(list, 0, -1n) } }, "shuffle-range", `${name} negative`);
    await verdict({ proof: { [name]: list.slice(1) } }, "shuffle-shape", `${name} too short`);
    await verdict({ proof: { [name]: [...list, 0n] } }, "shuffle-shape", `${name} too long`);
  }
  await verdict({ proof: { sum: proof.sum + q } }, "shuffle-range", "sum too large");
  await verdict(
    { proof: { challenge: proof.challenge + 2n ** BigInt(group.challengeBits) } },
    "shuffle-range",
    "challenge too wide",
  );
  await verdict({ proof: { challenge: -1n } }, "shuffle-range", "challenge negative");
  // Each commitment of the proof.
  for (const name of ["permutation", "chain"] as const) {
    const list = proof[name];
    const places = c.exhaustive ? [...list.keys()] : [...new Set([0, list.length - 1])];
    for (const i of places)
      await verdict(
        { proof: { [name]: put(list, i, com.mul(item(list, i), com.blind(1n))) } },
        "shuffle-proof",
        `${name} ${i}`,
      );
    await verdict(
      { proof: { [name]: put(list, 0, outsider) } },
      "shuffle-membership",
      `${name} outside the group`,
    );
    await verdict({ proof: { [name]: list.slice(1) } }, "shuffle-shape", `${name} too short`);
    if (n > 1)
      await verdict(
        { proof: { [name]: put(put(list, 0, item(list, 1)), 1, item(list, 0)) } },
        "shuffle-proof",
        `${name} exchanged`,
      );
  }
  // Values outside the group.
  await verdict(
    {
      rows: put(
        rows,
        0,
        first(row0, ([a]) => [a, outsider]),
      ),
    },
    "shuffle-membership",
    "an output outside the group",
  );
  await verdict(
    {
      input: put(
        input,
        0,
        first(item(input, 0), ([, b]) => [outsider, b]),
      ),
    },
    "shuffle-membership",
    "an input outside the group",
  );
  await verdict({ mix: { ...mix, key: outsider } }, "shuffle-membership", "a key outside");
  await verdict({ mix: { ...mix, key: group.one } }, "shuffle-membership", "the key one");
  // Shapes.
  await verdict({ rows: rows.slice(1) }, "shuffle-shape", "a row missing");
  await verdict({ rows: [...rows, row0] }, "shuffle-shape", "a row too many");
  await verdict({ rows: put(rows, 0, row0.slice(1)) }, "shuffle-shape", "a short row");
  await verdict({ rows: put(rows, 0, [...row0, item(row0, 0)]) }, "shuffle-shape", "a long row");
  await verdict({ input: [], rows: [] }, "shuffle-shape", "no rows");
  await verdict({ stage: 0 }, "shuffle-shape", "stage zero");
  if (n > 1) {
    const small = await pedersen(group, mix.context, n - 1);
    await verdict({ mix: { ...mix, commitment: small } }, "shuffle-shape", "a key too short");
  }
  return count;
}

async function deviationsOver<E>(
  group: Group<E>,
  n: number,
  width: number,
  outsider: E,
  exhaustive: boolean,
): Promise<number> {
  const { mix, secret } = await election(group, n);
  const input = ballots(group, mix.key, n, width);
  const { rows, proof } = await mixStage(mix, 1, input);
  assert.deepEqual(await verifyShuffle(mix, 1, input, rows, proof), accepted);
  return deviations({ mix, secret, input, rows, proof, outsider, exhaustive });
}

let refusals = 0;
refusals += await deviationsOver(narrow, 1, 1, -1n, true);
refusals += await deviationsOver(narrow, 6, 3, narrow.q, true);
refusals += await deviationsOver(wide, 5, 2, wide.q + 5n, true);
// In the integer group p - x has order 2q when x has order q.
refusals += await deviationsOver(integers, 2, 2, P - integers.g, false);
// Lists long enough to be tested as a whole, with outsiders of order 6q, 6, 3 and 2.
for (const outsider of [1n, nested.q, 2n * nested.q, 3n * nested.q])
  refusals += await deviationsOver(nested, 140, 1, outsider, false);

{
  // A whole-list test finds an outsider at any place, and two that cancel each other in the
  // product of the whole list.
  const group = nested;
  const n = 150;
  const { mix } = await election(group, n);
  const input = ballots(group, mix.key, n, 2);
  const { rows, proof } = await mixStage(mix, 1, input);
  const half = 3n * group.q;
  const moved = (list: readonly Row<bigint>[], i: number): Row<bigint>[] => {
    const [[a, b], second] = [item(item(list, i), 0), item(item(list, i), 1)];
    return put(list, i, [[a, group.mul(b, half)], second]);
  };
  for (const i of [0, 1, 77, n - 1]) {
    assert.deepEqual(
      await verifyShuffle(mix, 1, input, moved(rows, i), proof),
      refused("shuffle-membership"),
    );
    assert.deepEqual(
      await verifyShuffle(mix, 1, moved(input, i), rows, proof),
      refused("shuffle-membership"),
    );
    assert.deepEqual(
      await verifyShuffle(mix, 1, moved(input, i), rows, proof, true),
      refused("shuffle-proof"),
    );
    const strayed = put(proof.chain, i, group.mul(item(proof.chain, i), half));
    assert.deepEqual(
      await verifyShuffle(mix, 1, input, rows, { ...proof, chain: strayed }),
      refused("shuffle-membership"),
    );
    refusals += 4;
  }
  assert.equal(group.mul(half, half), group.one);
  // The same test, on its own, for whoever takes a chain one stage at a time.
  assert.equal(await listMembers(group, rows), true);
  assert.equal(await listMembers(group, moved(rows, 77)), false);
  assert.equal(await listMembers(group, moved(moved(rows, 3), 99)), false);
  assert.equal(await listMembers(group, rows.slice(0, 4)), true);
  assert.equal(await listMembers(group, moved(rows, 2).slice(0, 4)), false);
  assert.deepEqual(
    await verifyShuffle(mix, 1, input, moved(moved(rows, 3), 99), proof),
    refused("shuffle-membership"),
  );
  const permutation = put(
    put(proof.permutation, 0, group.mul(item(proof.permutation, 0), half)),
    n - 1,
    group.mul(item(proof.permutation, n - 1), half),
  );
  assert.deepEqual(
    await verifyShuffle(mix, 1, input, rows, { ...proof, permutation }),
    refused("shuffle-membership"),
  );
  refusals += 2;
}

{
  // The same in the integer group, where the residues modulo p are the larger group: p - x
  // has order 2q, and a power of 2q lies in the subgroup whose order is the other large prime.
  const group = integers;
  const n = 65;
  const { mix } = await election(group, n);
  const input = ballots(group, mix.key, n, 2);
  const { rows, proof } = await mixStage(mix, 1, input);
  assert.deepEqual(await verifyShuffle(mix, 1, input, rows, proof), accepted);
  const stray = pow(3n, 2n * Q);
  assert(stray !== 1n && !group.member(stray) && !group.member(P - 1n));
  const [[a, b], second] = [item(item(rows, n - 1), 0), item(item(rows, n - 1), 1)];
  for (const outsider of [P - b, group.mul(b, stray), 0n, P, P + b]) {
    assert.deepEqual(
      await verifyShuffle(mix, 1, input, put(rows, n - 1, [[a, outsider], second]), proof),
      refused("shuffle-membership"),
    );
    refusals++;
  }
  // Two sign changes cancel in the product of the whole list and are found all the same.
  const negated = (i: number): Row<bigint> => {
    const [x, y] = item(item(rows, i), 0);
    return [[P - x, y], item(item(rows, i), 1)];
  };
  assert.deepEqual(
    await verifyShuffle(mix, 1, input, put(put(rows, 5, negated(5)), 6, negated(6)), proof),
    refused("shuffle-membership"),
  );
  const strayed = put(proof.chain, 64, P - item(proof.chain, 64));
  assert.deepEqual(
    await verifyShuffle(mix, 1, input, rows, { ...proof, chain: strayed }),
    refused("shuffle-membership"),
  );
  refusals += 2;
}

/* A chain of mixers. */

interface Chain<E> {
  readonly mix: Mix<E, E>;
  readonly input: Row<E>[];
  readonly stages: Stage<E, E>[];
}
async function chain<E>(group: Group<E>, n: number, width: number): Promise<Chain<E>> {
  const { mix, secret } = await election(group, n);
  const input = ballots(group, mix.key, n, width);
  const stages: Stage<E, E>[] = [];
  let rows: readonly Row<E>[] = input;
  for (let k = 1; k <= 3; k++) {
    const stage = await mixStage(mix, k, rows);
    stages.push(stage);
    rows = stage.rows;
  }
  const [one, two, three] = [item(stages, 0), item(stages, 1), item(stages, 2)];
  assert.deepEqual(await verifyMix(mix, input, stages), accepted);
  assert.deepEqual(sorted(decrypt(group, secret, rows)), sorted(decrypt(group, secret, input)));
  assert.deepEqual(columnProducts(group, secret, rows), columnProducts(group, secret, input));
  // One stage's output digest is the next one's input digest, and a row digest names a row.
  assert.notEqual(hex(await listDigest(group, one.rows)), hex(await listDigest(group, input)));
  assert.notEqual(
    hex(await rowDigest(group, item(one.rows, 0))),
    hex(await rowDigest(group, item(two.rows, 0))),
  );
  const fails = async (changed: readonly Stage<E, E>[], stage: number, name: string) =>
    assert.deepEqual(
      await verifyMix(mix, input, changed),
      { ok: false, stage, refusal: "shuffle-proof" },
      name,
    );
  await fails([one, three], 2, "a stage left out");
  await fails([two, three], 1, "the first stage left out");
  await fails([one, three, two], 2, "two stages exchanged");
  await fails([one, { rows: two.rows, proof: three.proof }, three], 2, "another stage's proof");
  await fails([one, { rows: three.rows, proof: two.proof }, three], 2, "another stage's rows");
  await fails([one, one, three], 2, "a stage repeated");
  // A proof made for the right lists under the wrong stage number.
  const misnumbered = await mixStage(mix, 3, one.rows);
  await fails([one, misnumbered], 2, "a stage misnumbered");
  const again = await mixStage(mix, 2, one.rows);
  assert.deepEqual(await verifyMix(mix, input, [one, again]), accepted);
  assert.deepEqual(await verifyMix(mix, input, []), {
    ok: false,
    stage: 1,
    refusal: "shuffle-shape",
  });
  return { mix, input, stages };
}
await chain(wide, 4, 3);
await chain(integers, 3, 2);
{
  // The first stage's input is tested for membership, as every output is.
  const { mix, input, stages } = await chain(narrow, 7, 2);
  const [a] = item(item(input, 0), 0);
  const outside = put(input, 0, put(item(input, 0), 0, [a, narrow.q]));
  assert.deepEqual(await verifyMix(mix, outside, stages), {
    ok: false,
    stage: 1,
    refusal: "shuffle-membership",
  });
}

{
  // The digest of a list fixes its shape: the same elements as 2 rows of 3 and as 3 rows of 2.
  const { mix } = await election(narrow, 3);
  const cts = ballots(narrow, mix.key, 1, 6)[0] ?? [];
  const twoByThree = await listDigest(narrow, [cts.slice(0, 3), cts.slice(3)]);
  const threeByTwo = await listDigest(narrow, [cts.slice(0, 2), cts.slice(2, 4), cts.slice(4)]);
  assert.notEqual(hex(twoByThree), hex(threeByTwo));
}

/* Another commitment scheme takes the place of Pedersen's without a change to the argument.

   This one commits to each number in a place of its own, so a commitment fixes the numbers it
   opens to whatever anyone can compute. It costs a group element per place, which is the
   square of the list's length in all, and is here to exercise the interface. */
async function placewise<E>(
  group: Group<E>,
  seed: Uint8Array,
  size: number,
): Promise<Commitment<readonly E[]>> {
  const keys = await generators(group, seed, 0, size + 2);
  const h = item(keys, size + 1);
  const places = Array.from({ length: size + 2 }, (_, i) => i);
  return {
    id: await hash("test/placewise", text.encode(group.name), seed),
    size,
    bytes: (size + 2) * group.bytes,
    one: places.map(() => group.one),
    mul: (a, b) => a.map((x, i) => group.mul(x, item(b, i))),
    exp: (a, n) => a.map((x) => group.exp(x, n)),
    equal: (a, b) => a.every((x, i) => group.equal(x, item(b, i))),
    member: (a) => a.length === size + 2 && a.every((x) => group.member(x)),
    encode: (a) => Uint8Array.from(Buffer.concat(a.map((x) => group.encode(x)))),
    blind: (r) => places.map((i) => group.exp(i === 0 ? group.g : item(keys, i - 1), r)),
    base: (place) => places.map((i) => (i === place + 1 ? h : group.one)),
  };
}
for (const group of [narrow, wide]) {
  const n = 5;
  const { mix: pedersenMix, secret } = await election(group, n);
  const mix = { ...pedersenMix, commitment: await placewise(group, pedersenMix.context, n) };
  const input = ballots(group, mix.key, n, 2);
  const one = await mixStage(mix, 1, input);
  const two = await mixStage(mix, 2, one.rows);
  assert.deepEqual(await verifyMix(mix, input, [one, two]), accepted);
  assert.deepEqual(sorted(decrypt(group, secret, two.rows)), sorted(decrypt(group, secret, input)));
  assert.deepEqual(
    await verifyShuffle(mix, 1, input, put(one.rows, 0, item(input, 0)), one.proof),
    refused("shuffle-proof"),
  );
  const { links } = one.proof;
  assert.deepEqual(
    await verifyShuffle(mix, 1, input, one.rows, {
      ...one.proof,
      links: put(links, 2, (item(links, 2) + 1n) % group.q),
    }),
    refused("shuffle-proof"),
  );
  // A proof under one scheme says nothing under the other.
  const crossed = await mixStage(pedersenMix, 1, input);
  assert.notEqual(hex(mix.commitment.id), hex(pedersenMix.commitment.id));
  assert.deepEqual(
    await verifyShuffle(pedersenMix, 1, input, crossed.rows, crossed.proof),
    accepted,
  );
}

/* What the argument rests on.

   Its soundness is the binding of the commitments. Pedersen's are binding only while nobody can
   compute a discrete logarithm among the key elements and g. The two forgeries below pass every
   check of the verifier. They are here so that nobody reads more into an accepted proof than
   that, and so that a change which made the verifier stricter by accident would show. */

const sum = (q: bigint, terms: readonly bigint[]): bigint =>
  terms.reduce((a, b) => (((a + b) % q) + q) % q, 0n);
function inverse(q: bigint, x: bigint): bigint {
  let result = 1n;
  let base = ((x % q) + q) % q;
  for (let n = q - 2n; n > 0n; n >>= 1n) {
    if (n & 1n) result = (result * base) % q;
    base = (base * base) % q;
  }
  return result;
}

{
  // A prover who can take every discrete logarithm proves any output it likes. In the additive
  // group that is everyone. The ballots have two columns and their messages are plain marks.
  const group = narrow;
  const q = group.q;
  const { mix, secret } = await election(group, 4);
  const com = mix.commitment;
  const cast = (marks: readonly (readonly [bigint, bigint])[]): Row<bigint>[] =>
    marks.map((row) => row.map((mark) => encrypt(group, mix.key, mark)));
  const marksOf = (rows: readonly Row<bigint>[]): bigint[][] =>
    rows.map((row) => row.map(([a, b]) => (((b - secret * a) % q) + q) % q));
  async function forge(
    input: readonly Row<bigint>[],
    output: readonly Row<bigint>[],
  ): Promise<ShuffleProof<bigint>> {
    const before = marksOf(input);
    const after = marksOf(output);
    const blindings = input.map(() => below(q));
    return argue(mix, 1, input, output, blindings, (u) => {
      // Any numbers u' serve, as long as each column's marks weigh the same on both sides.
      // Two of them are solved for and the others are random.
      const permuted = output.map(() => below(q));
      const mark = (rows: bigint[][], i: number, k: number): bigint => item(item(rows, i), k);
      const target = [0, 1].map((k) =>
        sum(q, [
          ...u.map((x, j) => x * mark(before, j, k)),
          ...permuted.slice(2).map((x, i) => -x * mark(after, i + 2, k)),
        ]),
      );
      const [t0, t1] = [item(target, 0), item(target, 1)];
      const [a00, a01] = [mark(after, 0, 0), mark(after, 0, 1)];
      const [a10, a11] = [mark(after, 1, 0), mark(after, 1, 1)];
      const det = inverse(q, a00 * a11 - a10 * a01);
      permuted[0] = sum(q, [(t0 * a11 - a10 * t1) * det]);
      permuted[1] = sum(q, [(a00 * t1 - t0 * a01) * det]);
      const links = output.map(() => below(q));
      let blinding = 0n;
      let value = 1n;
      for (const [i, factor] of permuted.entries()) {
        blinding = (item(links, i) + factor * blinding) % q;
        value = (factor * value) % q;
      }
      const total = u.reduce((x, y) => (x * y) % q, 1n);
      return {
        permuted,
        links,
        // The commitments are opened with the logarithms of the key elements.
        sum: sum(q, [...blindings, ...permuted.map((_, i) => -com.base(i + 1))]),
        weighted: sum(q, [
          ...blindings.map((x, j) => x * item(u, j)),
          ...permuted.map((x, i) => -x * com.base(i + 1)),
        ]),
        product: sum(q, [blinding, com.base(0) * (value - total)]),
        columns: [0, 1].map((k) =>
          sum(q, [
            ...u.map((x, j) => x * item(item(item(input, j), k), 0)),
            ...permuted.map((x, i) => -x * item(item(item(output, i), k), 0)),
          ]),
        ),
      };
    });
  }
  // Three votes for the first option and one for the second become one and three.
  const cast1 = cast([
    [1n, 0n],
    [1n, 0n],
    [1n, 0n],
    [0n, 1n],
  ]);
  const flipped = cast([
    [1n, 0n],
    [0n, 1n],
    [0n, 1n],
    [0n, 1n],
  ]);
  assert.deepEqual(
    await verifyShuffle(mix, 1, cast1, flipped, await forge(cast1, flipped)),
    accepted,
  );
  assert.notDeepEqual(
    sorted(decrypt(group, secret, flipped)),
    sorted(decrypt(group, secret, cast1)),
  );
  // The totals of the two lists differ, so a count of the same ballots by addition, whose
  // proofs need no such assumption, would expose this forgery.
  assert.notDeepEqual(columnProducts(group, secret, flipped), columnProducts(group, secret, cast1));
  // A forgery that keeps every total and regroups the marks into other ballots would not be
  // exposed that way.
  const cast2 = cast([
    [1n, 0n],
    [0n, 1n],
    [1n, 0n],
    [0n, 1n],
  ]);
  const regrouped = cast([
    [1n, 0n],
    [0n, 1n],
    [1n, 1n],
    [0n, 0n],
  ]);
  assert.deepEqual(
    await verifyShuffle(mix, 1, cast2, regrouped, await forge(cast2, regrouped)),
    accepted,
  );
  assert.notDeepEqual(
    sorted(decrypt(group, secret, regrouped)),
    sorted(decrypt(group, secret, cast2)),
  );
  assert.deepEqual(columnProducts(group, secret, regrouped), columnProducts(group, secret, cast2));
}

{
  // In the integer group nobody is known to take logarithms. A mixer who knew the logarithms of
  // the key elements could still merge two ballots into one, without the election's secret.
  // The key elements are therefore hashed into the group by the verifier. Here they are not.
  const group = integers;
  const q = group.q;
  const n = 3;
  const { mix: honestMix, secret } = await election(group, n);
  const logs = Array.from({ length: n + 1 }, () => below(q));
  const known = await pedersenOver(
    group,
    honestMix.context,
    logs.map((x) => group.exp(group.g, x)),
  );
  const mix = { ...honestMix, commitment: known };
  const input = ballots(group, mix.key, n, 1);
  // Output 0 is input 0 times input 1. Outputs 1 and 2 are inputs 1 and 2. All re-encrypted.
  const fresh = input.map(() => below(q));
  const merged: Row<bigint>[] = [
    [
      [
        group.mul(item(item(input, 0), 0)[0], item(item(input, 1), 0)[0]),
        group.mul(item(item(input, 0), 0)[1], item(item(input, 1), 0)[1]),
      ],
    ],
    item(input, 1),
    item(input, 2),
  ];
  const output = shuffleWith(group, mix.key, merged, {
    permutation: [0, 1, 2],
    randomness: fresh.map((r) => [r]),
  });
  const blindings = input.map(() => below(q));
  const proof = await argue(
    mix,
    1,
    input,
    output,
    blindings.map((r) => group.exp(group.g, r)),
    (u) => {
      const [u0, u1, u2] = [item(u, 0), item(u, 1), item(u, 2)];
      const permuted = [u0, sum(q, [u1, -u0]), u2];
      const links = input.map(() => below(q));
      let blinding = 0n;
      let value = 1n;
      for (const [i, factor] of permuted.entries()) {
        blinding = (item(links, i) + factor * blinding) % q;
        value = (factor * value) % q;
      }
      return {
        permuted,
        links,
        sum: sum(q, [...blindings, ...logs.slice(1).map((x) => -x)]),
        weighted: sum(q, [
          ...blindings.map((x, j) => x * item(u, j)),
          ...permuted.map((x, i) => -x * item(logs, i + 1)),
        ]),
        product: sum(q, [blinding, item(logs, 0) * (value - ((u0 * u1 * u2) % q))]),
        columns: [
          sum(
            q,
            permuted.map((x, i) => -x * item(fresh, i)),
          ),
        ],
      };
    },
  );
  assert.deepEqual(await verifyShuffle(mix, 1, input, output, proof), accepted);
  const [m0, m1, m2] = decrypt(group, secret, input);
  const messages = decrypt(group, secret, output);
  assert.deepEqual(messages.slice(1), [m1, m2]);
  assert(m0 !== undefined && !messages.includes(m0));
  // Under key elements the verifier hashed into the group itself, the same proof is refused.
  assert.deepEqual(
    await verifyShuffle(honestMix, 1, input, output, proof),
    refused("shuffle-proof"),
  );
}

console.log(`shuffle: honest shuffles verified and ${refusals} deviations refused`);
