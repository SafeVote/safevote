/* A verifiable shuffle of rows of ElGamal ciphertexts.

   The proof is the one of Terelius and Wikström in the form Haenni, Locher, Koenig and Dubuis
   wrote down ("Pseudo-Code Algorithms for Verifiable Re-Encryption Mix-Nets", 2017), widened
   from one ciphertext to a row of them under one permutation, with responses of the form
   mask - challenge * secret and with the challenge in place of the commitments, as the other
   proofs of this repository have them.

   The group and the commitment scheme are interfaces. The argument uses the commitment scheme
   only through them, so another scheme that is linear over the integers modulo q can take the
   place of Pedersen's. Its soundness is the binding of that scheme and no more.

   Nothing here reads a clock or a file. Hashing and randomness come from the platform's
   WebCrypto. No width is fixed: scalars are as wide as q and challenges as wide as the group
   says.

   The mixer's code does not branch on a secret, and every loop has a public bound: a secret
   exponent goes through tables and buckets in which a digit only selects the stored element to
   multiply by. It is not constant time. BigInt arithmetic takes a time that depends on its
   operands, and the place that a secret digit or a secret position selects in memory can show
   to whoever observes the processor's cache. A mixer runs it on a machine it controls. */

/** Bytes backed by a plain ArrayBuffer, as WebCrypto requires. */
export type Bytes = Uint8Array<ArrayBuffer>;

/** A group of prime order, written multiplicatively. */
export interface Group<E> {
  /** Names the group and its encodings. It enters every statement hash. */
  readonly name: string;
  /** The prime order. */
  readonly q: bigint;
  /** Width of a challenge in bits. Two to this power must be below q. */
  readonly challengeBits: number;
  /** Width of an encoded element in bytes. */
  readonly bytes: number;
  readonly one: E;
  /** The generator that encryption uses. */
  readonly g: E;
  mul(a: E, b: E): E;
  /** `a` to the power `n`, for n from 0 to q - 1. It may take a time that depends on `n`:
      it is never given a secret. */
  exp(a: E, n: bigint): E;
  equal(a: E, b: E): boolean;
  /** Whether a decoded value is an element of the group. */
  member(a: E): boolean;
  /** Whether a decoded value lies in the larger group that `mul` multiplies in. A group gives
      this when it is much cheaper than `member`, and its long lists are then tested as a whole. */
  readonly inside?: (a: E) => boolean;
  /** The fixed-width encoding. Equal elements have equal encodings and no others do. */
  encode(a: E): Bytes;
  /** An element fixed by the seed, of which nobody knows a discrete logarithm. */
  hash(seed: Bytes): Promise<E>;
}

/** A commitment scheme that is linear over the integers modulo q.

    A commitment to the numbers m_1 … m_n with blinding r is
    `blind(r) · base(1)^m_1 · … · base(n)^m_n`, and a commitment to one number m in the chain is
    `blind(r) · base(0)^m`. The values form a group of exponent q under `mul`. The argument
    needs nothing else of the scheme. */
export interface Commitment<C> {
  /** Names the scheme and its key. It enters every statement hash. */
  readonly id: Bytes;
  /** The longest list this key commits to. */
  readonly size: number;
  /** Width of an encoded commitment in bytes. */
  readonly bytes: number;
  readonly one: C;
  mul(a: C, b: C): C;
  /** As a group's `exp`: never given a secret. */
  exp(a: C, n: bigint): C;
  equal(a: C, b: C): boolean;
  member(a: C): boolean;
  /** As a group's `inside`. */
  readonly inside?: (a: C) => boolean;
  encode(a: C): Bytes;
  /** The commitment to zero with blinding `r`. */
  blind(r: bigint): C;
  /** The key element of place `i`, for i from 0 to `size`. Place 0 carries the chain. */
  base(i: number): C;
}

/** An ElGamal ciphertext: g^r and key^r times the message. */
export type Ciphertext<E> = readonly [a: E, b: E];
/** One ballot: the same number of ciphertexts in every row of a list. */
export type Row<E> = readonly Ciphertext<E>[];

/** What a chain of mixers and its verifiers agree on before the first shuffle. */
export interface Mix<E, C> {
  readonly group: Group<E>;
  readonly commitment: Commitment<C>;
  /** The public key the rows are encrypted under. */
  readonly key: E;
  /** Binds the proofs to one election, one list and one group. */
  readonly context: Uint8Array;
}

/** What only the mixer knows about its own shuffle. */
export interface Witness {
  /** Output row i is input row `permutation[i]`, re-encrypted. */
  readonly permutation: ArrayLike<number>;
  /** `randomness[i][k]` re-encrypted ciphertext k of output row i. */
  readonly randomness: readonly (readonly bigint[])[];
}

/** A proof of shuffle. The names follow the specification's symbols. */
export interface ShuffleProof<C> {
  /** c_1 … c_N: the commitment to the permutation. */
  readonly permutation: readonly C[];
  /** ĉ_1 … ĉ_N: the chain of commitments. */
  readonly chain: readonly C[];
  /** c */
  readonly challenge: bigint;
  /** s_1 */
  readonly sum: bigint;
  /** s_2 */
  readonly product: bigint;
  /** s_3 */
  readonly weighted: bigint;
  /** s_4,1 … s_4,w */
  readonly columns: readonly bigint[];
  /** ŝ_1 … ŝ_N */
  readonly links: readonly bigint[];
  /** s'_1 … s'_N */
  readonly permuted: readonly bigint[];
}

/** The numbers a prover must know for the argument to succeed: a preimage of the public values
    under the map the argument is about. An honest mixer derives them from its permutation and
    its re-encryption randomness. */
export interface Opening {
  /** u'_1 … u'_N: for an honest shuffle the batch challenges in the output's order. */
  readonly permuted: readonly bigint[];
  /** r̂_1 … r̂_N: the blinding of each link of the chain. */
  readonly links: readonly bigint[];
  /** r̄ */
  readonly sum: bigint;
  /** r̂ */
  readonly product: bigint;
  /** r̃ */
  readonly weighted: bigint;
  /** ρ_1 … ρ_w */
  readonly columns: readonly bigint[];
}

/** Why a verifier refuses. The numbers are the checks of the specification. */
export type ShuffleRefusal =
  /** Check 1: a list, a row or a part of the proof has the wrong length. */
  | "shuffle-shape"
  /** Check 2: the challenge or a response is out of range. */
  | "shuffle-range"
  /** Check 3: the key, a ciphertext or a commitment is not an element of its group. */
  | "shuffle-membership"
  /** Check 9: the recomputed challenge differs from the proof's. */
  | "shuffle-proof";
export type ShuffleVerdict = { ok: true } | { ok: false; refusal: ShuffleRefusal };
/** One mixer's published work. */
export interface Stage<E, C> {
  readonly rows: readonly Row<E>[];
  readonly proof: ShuffleProof<C>;
}
export type MixVerdict =
  | { ok: true }
  /** `stage` counts from 1. */
  | { ok: false; stage: number; refusal: ShuffleRefusal };

interface Monoid<T> {
  readonly one: T;
  mul(a: T, b: T): T;
}
interface Module<T> extends Monoid<T> {
  exp(a: T, n: bigint): T;
}
interface Subgroup<T> extends Monoid<T> {
  member(a: T): boolean;
  readonly inside?: (a: T) => boolean;
}

const text = new TextEncoder();

/** The item at `i`. A missing item is a programming error, never a property of a proof. */
function at<T>(items: ArrayLike<T>, i: number): T {
  const item = items[i];
  if (item === undefined) throw Error("shuffle-index");
  return item;
}

const bitLength = (n: bigint): number => n.toString(2).length;

function word(n: number): Bytes {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, n);
  return bytes;
}

function natural(bytes: Uint8Array): bigint {
  let hex = "0x0";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return BigInt(hex);
}

function fixed(n: bigint, width: number): Bytes {
  const hex = n.toString(16).padStart(2 * width, "0");
  const out = new Uint8Array(width);
  for (let i = 0; i < width; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function join<T>(items: readonly T[], width: number, encode: (item: T) => Uint8Array): Bytes {
  const out = new Uint8Array(items.length * width);
  for (const [i, item] of items.entries()) {
    const bytes = encode(item);
    if (bytes.length !== width) throw Error("shuffle-encoding");
    out.set(bytes, i * width);
  }
  return out;
}

/** SHA-256 of "sv2/", the label, a zero byte, and each field after its length in four bytes. */
export async function hash(label: string, ...fields: Uint8Array[]): Promise<Bytes> {
  const head = text.encode("sv2/" + label);
  let size = head.length + 1;
  for (const field of fields) {
    if (field.length > 0xffffffff) throw Error("shuffle-encoding");
    size += 4 + field.length;
  }
  const input = new Uint8Array(size);
  const view = new DataView(input.buffer);
  input.set(head, 0);
  let offset = head.length + 1;
  for (const field of fields) {
    view.setUint32(offset, field.length);
    input.set(field, offset + 4);
    offset += 4 + field.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", input));
}

/** The first `bits` bits of the digest, continued by further digests when it is too short. */
async function integer(bits: number, digest: Bytes): Promise<bigint> {
  const size = (bits + 7) >> 3;
  const stream = new Uint8Array(Math.ceil(size / digest.length) * digest.length);
  stream.set(digest, 0);
  for (let j = 1; j * digest.length < size; j++)
    stream.set(await hash("shuffle/stream", digest, word(j)), j * digest.length);
  return natural(stream.subarray(0, size)) >> BigInt(size * 8 - bits);
}

/* Secret numbers. Each comes from the platform's random source. A number below q is 128 bits
   longer than q before it is reduced, so no loop depends on it and the bias is below 2^-128. */

const entropy = (bytes: number): bigint => natural(crypto.getRandomValues(new Uint8Array(bytes)));
const scalarBelow = (q: bigint): bigint => entropy((bitLength(q) + 135) >> 3) % q;

function randomOrder(n: number): Uint32Array {
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i + 1 < n; i++) {
    const k = i + Number(entropy(12) % BigInt(n - i));
    const held = at(order, i);
    order[i] = at(order, k);
    order[k] = held;
  }
  return order;
}

/* Products of powers. None of these branches on an exponent: a digit only selects which stored
   element is multiplied in. The verifier's `dual` is the exception and sees public numbers only. */

/** The window that makes a product of `n` powers with `bits`-bit exponents cheapest. */
function windowFor(n: number, bits: number): number {
  let best = 1;
  let least = Infinity;
  for (let c = 1; c <= 16; c++) {
    const cost = Math.ceil(bits / c) * (n + 2 ** (c + 1)) + bits;
    if (cost < least) {
      least = cost;
      best = c;
    }
  }
  return best;
}

/** `digits[j][i]` is digit j of exponent i in radix 2^c, the least significant first. */
function digitsOf(exponents: readonly bigint[], bits: number, c: number): Uint16Array[] {
  const mask = (1n << BigInt(c)) - 1n;
  const step = BigInt(c);
  const digits = Array.from(
    { length: Math.ceil(bits / c) },
    () => new Uint16Array(exponents.length),
  );
  for (const [i, exponent] of exponents.entries()) {
    let rest = exponent;
    for (const row of digits) {
      row[i] = Number(rest & mask);
      rest >>= step;
    }
  }
  return digits;
}

/** The product of `bases[i]` to the power of exponent i, by the bucket method. An element
    whose digit is zero goes to bucket zero, which is never read. */
function product<T>(
  m: Monoid<T>,
  bases: readonly T[],
  digits: readonly Uint16Array[],
  c: number,
): T {
  const buckets = Array.from({ length: 1 << c }, () => m.one);
  let result = m.one;
  for (let j = digits.length - 1; j >= 0; j--) {
    const row = at(digits, j);
    buckets.fill(m.one);
    for (const [i, base] of bases.entries()) {
      const digit = at(row, i);
      buckets[digit] = m.mul(at(buckets, digit), base);
    }
    let running = m.one;
    let sum = m.one;
    for (let digit = buckets.length - 1; digit >= 1; digit--) {
      running = m.mul(running, at(buckets, digit));
      sum = m.mul(sum, running);
    }
    result = m.mul(result, sum);
    if (j > 0) for (let s = 0; s < c; s++) result = m.mul(result, result);
  }
  return result;
}

/** Powers of one base, stored so that a power costs one multiplication per window. */
interface Table<T> {
  readonly c: number;
  /** `rows[j][d]` is the base to the power (d + 1) · 2^(c·j). */
  readonly rows: readonly (readonly T[])[];
  /** Undoes the "+ 1" of every row, so that no digit multiplies by one. */
  readonly offset: T;
}

function tableOf<T>(m: Module<T>, q: bigint, base: T, uses: number): Table<T> {
  const bits = bitLength(q);
  let c = 2;
  let least = Infinity;
  for (let width = 2; width <= 12; width++) {
    const cost = Math.ceil(bits / width) * (2 ** width + uses);
    if (cost < least) {
      least = cost;
      c = width;
    }
  }
  const rows: T[][] = [];
  let step = base;
  let all = m.one;
  for (let j = 0; j < Math.ceil(bits / c); j++) {
    const row = [step];
    for (let d = 1; d < 1 << c; d++) row.push(m.mul(at(row, d - 1), step));
    rows.push(row);
    all = m.mul(all, step);
    step = at(row, (1 << c) - 1);
  }
  return { c, rows, offset: m.exp(all, q - 1n) };
}

function power<T>(m: Monoid<T>, table: Table<T>, n: bigint): T {
  const mask = (1n << BigInt(table.c)) - 1n;
  const step = BigInt(table.c);
  let rest = n;
  let result = table.offset;
  for (const row of table.rows) {
    result = m.mul(result, at(row, Number(rest & mask)));
    rest >>= step;
  }
  return result;
}

/** The first sixteen powers of `x`. */
function small<T>(m: Monoid<T>, x: T): T[] {
  const powers = [m.one, x];
  for (let d = 2; d < 16; d++) powers.push(m.mul(at(powers, d - 1), x));
  return powers;
}

/** x^a · y^b from the first sixteen powers of each. For public exponents only. */
function dual<T>(
  m: Monoid<T>,
  xs: readonly T[],
  a: bigint,
  ys: readonly T[],
  b: bigint,
  bits: number,
): T {
  let result = m.one;
  let started = false;
  for (let shift = (Math.ceil(bits / 4) - 1) * 4; shift >= 0; shift -= 4) {
    if (started) for (let s = 0; s < 4; s++) result = m.mul(result, result);
    const da = Number((a >> BigInt(shift)) & 15n);
    const db = Number((b >> BigInt(shift)) & 15n);
    if (da !== 0) result = m.mul(result, at(xs, da));
    if (db !== 0) result = m.mul(result, at(ys, db));
    started ||= da !== 0 || db !== 0;
  }
  return result;
}

/* Hashes of the statement. */

const rowBytes = <E>(group: Group<E>, row: Row<E>): Bytes =>
  join(row.flat(), group.bytes, (x) => group.encode(x));

/** The digest of one row. It names a ballot of the final list without naming a voter. */
export const rowDigest = <E>(group: Group<E>, row: Row<E>): Promise<Bytes> =>
  hash("shuffle/row", rowBytes(group, row));

/** The digest of a list of rows. One stage's output digest is the next stage's input digest. */
export async function listDigest<E>(group: Group<E>, rows: readonly Row<E>[]): Promise<Bytes> {
  const digests = new Uint8Array(rows.length * 32);
  for (const [i, row] of rows.entries()) digests.set(await rowDigest(group, row), i * 32);
  return hash("shuffle/list", word(rows.length), word(rows[0]?.length ?? 0), digests);
}

const statementOf = <E, C>(
  mix: Mix<E, C>,
  stage: number,
  n: number,
  width: number,
  input: Bytes,
  output: Bytes,
): Promise<Bytes> =>
  hash(
    "shuffle/statement",
    mix.context,
    word(stage),
    text.encode(mix.group.name),
    word(mix.group.challengeBits),
    mix.commitment.id,
    mix.group.encode(mix.key),
    word(n),
    word(width),
    input,
    output,
  );

/** The seed that fixes the statement and the commitment to the permutation, and the batch
    challenges u_1 … u_N drawn from it. */
async function batchOf<E, C>(
  mix: Mix<E, C>,
  statement: Bytes,
  permutation: readonly C[],
): Promise<{ seed: Bytes; u: bigint[] }> {
  const com = mix.commitment;
  const seed = await hash(
    "shuffle/permutation",
    statement,
    join(permutation, com.bytes, (x) => com.encode(x)),
  );
  const u: bigint[] = [];
  for (let i = 1; i <= permutation.length; i++)
    u.push(await integer(mix.group.challengeBits, await hash("shuffle/batch", seed, word(i))));
  return { seed, u };
}

/** The prover's first message of the argument. A proof carries the challenge in its place,
    and the verifier computes it back. */
export interface Commitments<E, C> {
  /** t_1 */
  readonly t1: C;
  /** t_2 */
  readonly t2: C;
  /** t_3 */
  readonly t3: C;
  /** t_4,1 … t_4,w */
  readonly t4: readonly Ciphertext<E>[];
  /** t̂_1 … t̂_N */
  readonly links: readonly C[];
}

async function challengeOf<E, C>(
  mix: Mix<E, C>,
  seed: Bytes,
  chain: readonly C[],
  t: Commitments<E, C>,
): Promise<bigint> {
  const { group, commitment: com } = mix;
  const encode = (x: C): Bytes => com.encode(x);
  return integer(
    group.challengeBits,
    await hash(
      "shuffle/challenge",
      seed,
      join(chain, com.bytes, encode),
      encode(t.t1),
      encode(t.t2),
      encode(t.t3),
      rowBytes(group, t.t4),
      join(t.links, com.bytes, encode),
    ),
  );
}

/** The length of every row, or zero when the rows differ or the list is empty. */
function widthOf<E>(rows: readonly Row<E>[]): number {
  const width = rows[0]?.length ?? 0;
  return rows.every((row) => row.length === width) ? width : 0;
}

/** Column k of a list, as the first and the second parts of its ciphertexts. */
function column<E>(rows: readonly Row<E>[], k: number): [a: E[], b: E[]] {
  const a: E[] = [];
  const b: E[] = [];
  for (const row of rows) {
    const [x, y] = at(row, k);
    a.push(x);
    b.push(y);
  }
  return [a, b];
}

const bases = <C>(com: Commitment<C>, n: number): C[] =>
  Array.from({ length: n }, (_, i) => com.base(i + 1));

/* Pedersen's commitments in the group itself. */

/** The key elements of places `from` to `to - 1`, each hashed into the group from the seed and
    its place. A verifier derives them itself and never takes them from a mixer. */
export async function generators<E>(
  group: Group<E>,
  seed: Uint8Array,
  from: number,
  to: number,
): Promise<E[]> {
  const found: E[] = [];
  for (let i = from; i < to; i++)
    found.push(
      await group.hash(await hash("shuffle/generator", text.encode(group.name), seed, word(i))),
    );
  return found;
}

/** Pedersen's scheme over `elements`, which must be `generators(group, seed, 0, n + 1)`.
    Binding holds while nobody can find a discrete logarithm among them and g. */
export async function pedersenOver<E>(
  group: Group<E>,
  seed: Uint8Array,
  elements: readonly E[],
): Promise<Commitment<E>> {
  const size = elements.length - 1;
  const g = tableOf(group, group.q, group.g, 4 * size + 4);
  return {
    id: await hash("shuffle/pedersen", text.encode(group.name), seed),
    size,
    bytes: group.bytes,
    one: group.one,
    mul: (a, b) => group.mul(a, b),
    exp: (a, n) => group.exp(a, n),
    equal: (a, b) => group.equal(a, b),
    member: (a) => group.member(a),
    ...(group.inside === undefined ? {} : { inside: group.inside }),
    encode: (a) => group.encode(a),
    blind: (r) => power(group, g, r),
    base: (i) => at(elements, i),
  };
}

/** Pedersen's scheme for lists of up to `size` rows, with its key derived from the seed. */
export const pedersen = async <E>(
  group: Group<E>,
  seed: Uint8Array,
  size: number,
): Promise<Commitment<E>> => pedersenOver(group, seed, await generators(group, seed, 0, size + 1));

/* The mixer. */

/** Re-encrypts and reorders `input` as the witness says. */
export function shuffleWith<E>(
  group: Group<E>,
  key: E,
  input: readonly Row<E>[],
  witness: Witness,
): Row<E>[] {
  const uses = input.length * widthOf(input);
  const g = tableOf(group, group.q, group.g, uses);
  const k = tableOf(group, group.q, key, uses);
  return input.map((_, i) => {
    const randomness = at(witness.randomness, i);
    return at(input, at(witness.permutation, i)).map(([a, b], j): Ciphertext<E> => {
      const r = at(randomness, j);
      return [group.mul(a, power(group, g, r)), group.mul(b, power(group, k, r))];
    });
  });
}

/** Shuffles `input` under a fresh secret permutation and fresh randomness. */
export function shuffle<E>(
  group: Group<E>,
  key: E,
  input: readonly Row<E>[],
): { rows: Row<E>[]; witness: Witness } {
  const witness: Witness = {
    permutation: randomOrder(input.length),
    randomness: input.map((row) => row.map(() => scalarBelow(group.q))),
  };
  return { rows: shuffleWith(group, key, input, witness), witness };
}

/** The argument proper. It proves knowledge of an opening: numbers that explain the public
    values under the commitment scheme and the encryption. `open` is given the batch challenges
    and returns the opening. Whoever can open the commitments in a way that no permutation
    explains gets a proof all the same: that is why the scheme must be binding. */
export async function argue<E, C>(
  mix: Mix<E, C>,
  stage: number,
  input: readonly Row<E>[],
  output: readonly Row<E>[],
  permutation: readonly C[],
  open: (u: readonly bigint[]) => Opening,
): Promise<ShuffleProof<C>> {
  const { group, commitment: com, key } = mix;
  const q = group.q;
  const n = input.length;
  const width = widthOf(input);
  if (n < 1 || n > com.size || width < 1 || output.length !== n || widthOf(output) !== width)
    throw Error("shuffle-shape");
  const statement = await statementOf(
    mix,
    stage,
    n,
    width,
    await listDigest(group, input),
    await listDigest(group, output),
  );
  const { seed, u } = await batchOf(mix, statement, permutation);
  const opening = open(u);

  // ĉ_i = blind(R_i) · base(0)^U_i, where R and U follow the chain's own recurrence.
  const h = tableOf(com, q, com.base(0), 2 * n);
  const link = (blinding: bigint, value: bigint): C =>
    com.mul(com.blind(blinding), power(com, h, value));
  const blindings = [0n];
  const values = [1n];
  const chain: C[] = [];
  for (let i = 0; i < n; i++) {
    const factor = at(opening.permuted, i);
    blindings.push((at(opening.links, i) + factor * at(blindings, i)) % q);
    values.push((factor * at(values, i)) % q);
    chain.push(link(at(blindings, i + 1), at(values, i + 1)));
  }

  const w1 = scalarBelow(q);
  const w2 = scalarBelow(q);
  const w3 = scalarBelow(q);
  const w4 = Array.from({ length: width }, () => scalarBelow(q));
  const wLinks = Array.from({ length: n }, () => scalarBelow(q));
  const wPermuted = Array.from({ length: n }, () => scalarBelow(q));
  const bits = bitLength(q);
  const c = windowFor(n, bits);
  const digits = digitsOf(wPermuted, bits, c);
  const g = tableOf(group, q, group.g, width);
  const k = tableOf(group, q, key, width);
  const t: Commitments<E, C> = {
    t1: com.blind(w1),
    t2: com.blind(w2),
    t3: com.mul(com.blind(w3), product(com, bases(com, n), digits, c)),
    t4: w4.map((mask, j): Ciphertext<E> => {
      const [a, b] = column(output, j);
      return [
        group.mul(power(group, g, mask), product(group, a, digits, c)),
        group.mul(power(group, k, mask), product(group, b, digits, c)),
      ];
    }),
    links: wLinks.map((mask, i) => {
      const factor = at(wPermuted, i);
      return link((mask + factor * at(blindings, i)) % q, (factor * at(values, i)) % q);
    }),
  };
  const challenge = await challengeOf(mix, seed, chain, t);
  const answer = (mask: bigint, secret: bigint): bigint =>
    (((mask - challenge * secret) % q) + q) % q;
  return {
    permutation,
    chain,
    challenge,
    sum: answer(w1, opening.sum),
    product: answer(w2, opening.product),
    weighted: answer(w3, opening.weighted),
    columns: w4.map((mask, j) => answer(mask, at(opening.columns, j))),
    links: wLinks.map((mask, i) => answer(mask, at(opening.links, i))),
    permuted: wPermuted.map((mask, i) => answer(mask, at(opening.permuted, i))),
  };
}

/** Proves that `output` is `input` shuffled as the witness says. */
export async function proveShuffle<E, C>(
  mix: Mix<E, C>,
  stage: number,
  input: readonly Row<E>[],
  output: readonly Row<E>[],
  witness: Witness,
): Promise<ShuffleProof<C>> {
  const { group, commitment: com } = mix;
  const q = group.q;
  const n = input.length;
  const order = witness.permutation;
  const seen = new Uint8Array(n);
  for (let i = 0; i < Math.min(n, order.length); i++) seen[at(order, i)] = 1;
  if (order.length !== n || seen.includes(0)) throw Error("shuffle-witness");
  // c_j = blind(r_j) · base(i) for the output place i that input row j goes to.
  const r = Array.from({ length: n }, () => 0n);
  const permutation = Array.from({ length: n }, () => com.one);
  for (let i = 0; i < n; i++) {
    const j = at(order, i);
    r[j] = scalarBelow(q);
    permutation[j] = com.mul(com.blind(at(r, j)), com.base(i + 1));
  }
  return argue(mix, stage, input, output, permutation, (u) => {
    const permuted = Array.from(order, (j) => at(u, j));
    const links = permuted.map(() => scalarBelow(q));
    let sum = 0n;
    let weighted = 0n;
    for (const [j, blinding] of r.entries()) {
      sum = (sum + blinding) % q;
      weighted = (weighted + blinding * at(u, j)) % q;
    }
    let last = 0n;
    for (const [i, factor] of permuted.entries()) last = (at(links, i) + factor * last) % q;
    const columns = at(input, 0).map((_, j) => {
      let total = 0n;
      for (const [i, factor] of permuted.entries())
        total = (total + at(at(witness.randomness, i), j) * factor) % q;
      return (q - total) % q;
    });
    return { permuted, links, sum, product: last, weighted, columns };
  });
}

/** One mixer's whole turn: shuffle, prove, forget the witness. */
export async function mixStage<E, C>(
  mix: Mix<E, C>,
  stage: number,
  input: readonly Row<E>[],
): Promise<Stage<E, C>> {
  const { rows, witness } = shuffle(mix.group, mix.key, input);
  return { rows, proof: await proveShuffle(mix, stage, input, rows, witness) };
}

/* The verifier. */

const refuse = (refusal: ShuffleRefusal): ShuffleVerdict => ({ ok: false, refusal });

/** How many products a long list is tested by. */
const subsets = 128;

/** Whether every element is in the group. `seed` must be a digest that fixes every element.

    Where the group has no cheaper test, or the list is short, each element is tested. Otherwise
    every element is first found to lie in the larger group. Then each element is multiplied
    into some of at least 128 products, as the bits of a hash of the seed and of the element's
    place say, and the products are tested. If one element is outside the group, each product
    is outside it for at least one of the two values of that element's bit, so the list passes
    with probability 2^-128 at most. The products are built from buckets: the bits are read
    c at a time, and an element costs one multiplication for every c of its bits. */
async function allMembers<T>(
  g: Subgroup<T>,
  elements: readonly T[],
  seed: Bytes,
): Promise<boolean> {
  const inside = g.inside;
  if (inside === undefined || elements.length <= 2 * subsets)
    return elements.every((x) => g.member(x));
  if (!elements.every((x) => inside(x))) return false;
  let c = 1;
  let least = Infinity;
  for (let width = 1; width <= 12; width++) {
    const cost = Math.ceil(subsets / width) * (elements.length + 2 ** (width + 1));
    if (cost < least) {
      least = cost;
      c = width;
    }
  }
  const windows = Math.ceil(subsets / c);
  const mask = (1n << BigInt(c)) - 1n;
  const step = BigInt(c);
  const buckets = Array.from({ length: windows }, () =>
    Array.from({ length: 1 << c }, () => g.one),
  );
  for (const [i, x] of elements.entries()) {
    let bits = await integer(windows * c, await hash("shuffle/subset", seed, word(i)));
    for (const row of buckets) {
      const digit = Number(bits & mask);
      row[digit] = g.mul(at(row, digit), x);
      bits >>= step;
    }
  }
  // The product for bit t of a window is that of the buckets whose number has bit t set.
  for (const row of buckets) {
    let level = row;
    while (level.length > 1) {
      const half = level.length / 2;
      const lower = level.slice(0, half);
      let upper = g.one;
      for (const [d, x] of level.slice(half).entries()) {
        upper = g.mul(upper, x);
        lower[d] = g.mul(at(lower, d), x);
      }
      if (!g.member(upper)) return false;
      level = lower;
    }
  }
  return true;
}

/** Checks 6 and 7: the commitments that the lists, the batch challenges `u`, the challenge and
    the responses determine. It tests no shape, range or membership, and it hashes nothing. */
export function commitmentsOf<E, C>(
  mix: Mix<E, C>,
  input: readonly Row<E>[],
  output: readonly Row<E>[],
  proof: ShuffleProof<C>,
  u: readonly bigint[],
): Commitments<E, C> {
  const { group, commitment: com, key } = mix;
  const q = group.q;
  const n = input.length;
  // 6. The public values the argument is about.
  const key0 = com.base(0);
  const keys = bases(com, n);
  const times = (a: C, b: C): C => com.mul(a, b);
  const sum = com.mul(
    proof.permutation.reduce(times, com.one),
    com.exp(keys.reduce(times, com.one), q - 1n),
  );
  const total = u.reduce((a, b) => (a * b) % q, 1n);
  const last = com.mul(at(proof.chain, n - 1), com.exp(key0, (q - total) % q));
  const cu = windowFor(n, group.challengeBits);
  const du = digitsOf(u, group.challengeBits, cu);
  const weighted = product(com, proof.permutation, du, cu);
  // 7. The commitments that the challenge and the responses determine.
  const e = proof.challenge;
  const bits = bitLength(q);
  const cs = windowFor(n, bits);
  const ds = digitsOf(proof.permuted, bits, cs);
  const t4: Ciphertext<E>[] = [];
  for (const [j, response] of proof.columns.entries()) {
    const [a, b] = column(input, j);
    const [a2, b2] = column(output, j);
    t4.push([
      group.mul(
        group.mul(group.exp(product(group, a, du, cu), e), group.exp(group.g, response)),
        product(group, a2, ds, cs),
      ),
      group.mul(
        group.mul(group.exp(product(group, b, du, cu), e), group.exp(key, response)),
        product(group, b2, ds, cs),
      ),
    ]);
  }
  const links: C[] = [];
  let before = small(com, key0);
  for (const [i, value] of proof.chain.entries()) {
    const here = small(com, value);
    links.push(
      com.mul(
        dual(com, here, e, before, at(proof.permuted, i), bits),
        com.blind(at(proof.links, i)),
      ),
    );
    before = here;
  }
  return {
    t1: com.mul(com.exp(sum, e), com.blind(proof.sum)),
    t2: com.mul(com.exp(last, e), com.blind(proof.product)),
    t3: com.mul(
      com.mul(com.exp(weighted, e), com.blind(proof.weighted)),
      product(com, keys, ds, cs),
    ),
    t4,
    links,
  };
}

async function check<E, C>(
  mix: Mix<E, C>,
  stage: number,
  input: readonly Row<E>[],
  inputDigest: Bytes,
  inputIsChecked: boolean,
  output: readonly Row<E>[],
  outputDigest: Bytes,
  proof: ShuffleProof<C>,
): Promise<ShuffleVerdict> {
  const { group, commitment: com, key } = mix;
  const q = group.q;
  const n = input.length;
  const width = widthOf(input);
  // 1. Shapes.
  if (
    !Number.isInteger(stage) ||
    stage < 1 ||
    stage > 0xffffffff ||
    n < 1 ||
    n > com.size ||
    width < 1 ||
    output.length !== n ||
    widthOf(output) !== width ||
    proof.permutation.length !== n ||
    proof.chain.length !== n ||
    proof.links.length !== n ||
    proof.permuted.length !== n ||
    proof.columns.length !== width
  )
    return refuse("shuffle-shape");
  // 2. Ranges.
  const responses = [
    proof.sum,
    proof.product,
    proof.weighted,
    ...proof.columns,
    ...proof.links,
    ...proof.permuted,
  ];
  if (
    proof.challenge < 0n ||
    proof.challenge >> BigInt(group.challengeBits) !== 0n ||
    !responses.every((s) => s >= 0n && s < q)
  )
    return refuse("shuffle-range");
  // 3. Membership.
  const commitments = [...proof.permutation, ...proof.chain];
  if (
    !group.member(key) ||
    group.equal(key, group.one) ||
    !(inputIsChecked || (await allMembers(group, input.flat(2), inputDigest))) ||
    !(await allMembers(group, output.flat(2), outputDigest)) ||
    !(await allMembers(
      com,
      commitments,
      await hash(
        "shuffle/commitments",
        join(commitments, com.bytes, (x) => com.encode(x)),
      ),
    ))
  )
    return refuse("shuffle-membership");
  // 4 and 5. The statement and the batch challenges.
  const statement = await statementOf(mix, stage, n, width, inputDigest, outputDigest);
  const { seed, u } = await batchOf(mix, statement, proof.permutation);
  // 6 and 7. The commitments that the challenge and the responses determine.
  const t = commitmentsOf(mix, input, output, proof, u);
  // 8 and 9. The challenge they hash to.
  return (await challengeOf(mix, seed, proof.chain, t)) === proof.challenge
    ? { ok: true }
    : refuse("shuffle-proof");
}

/** Whether every ciphertext of a list is in the group, tested as `verifyShuffle` tests its
    lists. Whoever takes a chain one stage at a time tests the first input with this. */
export const listMembers = async <E>(group: Group<E>, rows: readonly Row<E>[]): Promise<boolean> =>
  allMembers(group, rows.flat(2), await listDigest(group, rows));

/** Checks one proof of shuffle. `inputIsChecked` says that the caller has already tested every
    input ciphertext for membership, as a verifier of the previous stage has. */
export async function verifyShuffle<E, C>(
  mix: Mix<E, C>,
  stage: number,
  input: readonly Row<E>[],
  output: readonly Row<E>[],
  proof: ShuffleProof<C>,
  inputIsChecked = false,
): Promise<ShuffleVerdict> {
  return check(
    mix,
    stage,
    input,
    await listDigest(mix.group, input),
    inputIsChecked,
    output,
    await listDigest(mix.group, output),
    proof,
  );
}

/** Checks a chain of mixers: stage k shuffles the output of stage k - 1, and the first one
    shuffles `input`. An empty chain is refused. */
export async function verifyMix<E, C>(
  mix: Mix<E, C>,
  input: readonly Row<E>[],
  stages: readonly Stage<E, C>[],
): Promise<MixVerdict> {
  if (stages.length < 1) return { ok: false, stage: 1, refusal: "shuffle-shape" };
  let rows = input;
  let digest = await listDigest(mix.group, input);
  for (const [i, stage] of stages.entries()) {
    const next = await listDigest(mix.group, stage.rows);
    const verdict = await check(mix, i + 1, rows, digest, i > 0, stage.rows, next, stage.proof);
    if (!verdict.ok) return { ok: false, stage: i + 1, refusal: verdict.refusal };
    rows = stage.rows;
    digest = next;
  }
  return { ok: true };
}

/** The proof as bytes: c_1 … c_N, ĉ_1 … ĉ_N, then c, s_1, s_2, s_3, s_4,1 … s_4,w, ŝ_1 … ŝ_N
    and s'_1 … s'_N, every commitment in its fixed width and every number in the width of q. */
export function encodeProof<E, C>(mix: Mix<E, C>, proof: ShuffleProof<C>): Bytes {
  const com = mix.commitment;
  const width = (bitLength(mix.group.q) + 7) >> 3;
  const numbers = [
    proof.challenge,
    proof.sum,
    proof.product,
    proof.weighted,
    ...proof.columns,
    ...proof.links,
    ...proof.permuted,
  ];
  const commitments = join([...proof.permutation, ...proof.chain], com.bytes, (x) => com.encode(x));
  const out = new Uint8Array(commitments.length + numbers.length * width);
  out.set(commitments, 0);
  out.set(
    join(numbers, width, (x) => fixed(x, width)),
    commitments.length,
  );
  return out;
}
