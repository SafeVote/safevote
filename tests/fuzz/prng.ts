// The fuzzer's only source of randomness: xoshiro128** seeded through splitmix32.
// It reads no clock and no system entropy, so a seed and a path of labels always
// give the same stream on every machine.

/** A deterministic stream of random values. */
export interface Rng {
  /** The next 32 uniformly random bits as an unsigned integer. */
  u32: () => number;
  /** A uniform integer in [0, n) for 1 <= n <= 2^32. */
  below: (n: number) => number;
  /** A uniform integer in [low, high], both included. */
  between: (low: number, high: number) => number;
  /** True with probability `numerator / denominator`. */
  chance: (numerator: number, denominator: number) => boolean;
  /** One item of a list that must not be empty. */
  pick: <Item>(items: readonly Item[]) => Item;
  /** One item, chosen in proportion to its weight. */
  weighted: <Item>(items: readonly Item[], weight: (item: Item) => number) => Item;
  /** The items in a uniformly random order. */
  shuffled: <Item>(items: readonly Item[]) => Item[];
  bytes: (length: number) => Uint8Array<ArrayBuffer>;
  /** A uniform integer of at most `bits` bits. */
  bits: (bits: number) => bigint;
  /** A uniform integer in [0, n). */
  bigBelow: (n: bigint) => bigint;
}

const mix = (value: number): number => {
  let z = (value + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
};

const rotl = (x: number, k: number): number => (x << k) | (x >>> (32 - k));

/** A label as a 32-bit number (FNV-1a over its UTF-16 code units). */
export function labelWord(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * The generator for one labelled task under a seed. Equal arguments give equal
 * streams and any differing path gives an unrelated one.
 */
export function rngFor(seed: number, ...path: readonly (number | string)[]): Rng {
  if (!Number.isSafeInteger(seed) || seed < 0) throw Error("seed-out-of-range");
  // Absorb the seed and every path element into four words of state.
  const state = [0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344];
  const absorb = (word: number): void => {
    for (const [i, s] of state.entries()) state[i] = mix(s ^ mix(word + i));
    const [a = 0, b = 0, c = 0, d = 0] = state;
    state[0] = mix(a ^ d);
    state[1] = mix(b ^ a);
    state[2] = mix(c ^ b);
    state[3] = mix(d ^ c);
  };
  absorb(seed % 0x100000000);
  absorb(Math.floor(seed / 0x100000000));
  for (const part of path) {
    if (typeof part === "string") {
      absorb(0x5bd1e995);
      absorb(part.length);
      absorb(labelWord(part));
    } else {
      if (!Number.isSafeInteger(part) || part < 0) throw Error("path-out-of-range");
      absorb(0x1b873593);
      absorb(part % 0x100000000);
      absorb(Math.floor(part / 0x100000000));
    }
  }
  let [a = 1, b = 2, c = 3, d = 4] = state;
  if ((a | b | c | d) === 0) a = 1;
  const u32 = (): number => {
    const result = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
    const t = b << 9;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = rotl(d, 11);
    return result;
  };
  const below = (n: number): number => {
    if (!Number.isInteger(n) || n < 1 || n > 0x100000000) throw Error("range-out-of-bounds");
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      const x = u32();
      if (x < limit) return x % n;
    }
  };
  const pick = <Item>(items: readonly Item[]): Item => {
    const item = items[below(items.length)];
    if (item === undefined) throw Error("empty-choice");
    return item;
  };
  const bytes = (length: number): Uint8Array<ArrayBuffer> => {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = u32() >>> 24;
    return out;
  };
  const bits = (count: number): bigint => {
    let value = 0n;
    for (let done = 0; done < count; done += 32) value = (value << 32n) | BigInt(u32());
    return value >> BigInt((32 - (count % 32)) % 32);
  };
  const bigBelow = (n: bigint): bigint => {
    if (n <= 0n) throw Error("range-out-of-bounds");
    const width = n.toString(2).length;
    for (;;) {
      const x = bits(width);
      if (x < n) return x;
    }
  };
  return {
    u32,
    below,
    between: (low, high) => low + below(high - low + 1),
    chance: (numerator, denominator) => below(denominator) < numerator,
    pick,
    weighted: (items, weight) => {
      const total = items.reduce((sum, item) => sum + weight(item), 0);
      if (!Number.isInteger(total) || total < 1) throw Error("empty-choice");
      let target = below(total);
      for (const item of items) {
        target -= weight(item);
        if (target < 0) return item;
      }
      throw Error("empty-choice");
    },
    shuffled: (items) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = below(i + 1);
        const x = out[i],
          y = out[j];
        if (x !== undefined && y !== undefined) {
          out[i] = y;
          out[j] = x;
        }
      }
      return out;
    },
    bytes,
    bits,
    bigBelow,
  };
}
