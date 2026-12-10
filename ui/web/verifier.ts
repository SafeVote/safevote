/* Shared encoding and arithmetic primitives for the legacy box-1 harness. */

/** Bytes backed by a plain ArrayBuffer, as WebCrypto requires. */
export type Bytes = Uint8Array<ArrayBuffer>;
/** A 4096-bit group element as two 256-byte lowercase hex halves. */
export type GroupWire = [high: string, low: string];
/** An ElGamal ciphertext on the wire. */
export type CipherWire = [a: GroupWire, b: GroupWire];
/** A Schnorr-style challenge and response, each a 32-byte hex scalar. */
export type ProofWire = [challenge: string, response: string];
/** One encrypted bit with its zero-or-one disjunctive proof. */
export type BitWire = [ciphertext: CipherWire, zero: ProofWire, one: ProofWire];
/** A decoded ElGamal ciphertext. */
export type Ciphertext = [a: bigint, b: bigint];
/** A decoded pair of scalars. */
type ScalarPair = [bigint, bigint];
/** A witness index in decimal and that witness's RSA-PSS signature in hex. */
export type QuorumSignature = [index: string, signature: string];

export interface WebVerifier {
  /** Returns `x` if it is an array of exactly `n` items, else throws `invalid-wire`. */
  arr: (x: unknown, n: number) => unknown[];
  /** Parses a canonical decimal no greater than `max`. */
  count: (s: unknown, max: number) => number;
  /** Decodes a 2048-bit RSA modulus in hex. */
  rsaBytes: (s: unknown) => Bytes;
  /** Checks an RSA-PSS SHA-256 signature under a hex modulus. */
  signed: (modulus: unknown, message: BufferSource, signature: unknown) => Promise<boolean>;
  /** Whether `n` lies in the order-Q subgroup. */
  member: (n: bigint) => boolean;
  pair: (v: unknown) => ScalarPair;
  /** Requires three distinct valid witness signatures, else throws `error`. */
  quorum: (
    witnesses: readonly unknown[],
    message: BufferSource,
    signatures: unknown,
    error: string,
  ) => Promise<void>;
  sha: (bytes: BufferSource) => Promise<Bytes>;
  cat: (...parts: Uint8Array[]) => Bytes;
  word: (n: number) => Bytes;
  /** Decodes exactly `n` bytes of lowercase hex, else throws `invalid-hex`. */
  raw: (s: unknown, n: number) => Bytes;
  /** Returns `s` if it is exactly `n` bytes of lowercase hex, else throws `invalid-hex`. */
  digits: (s: unknown, n: number) => string;
  hex: (bytes: ArrayLike<number>) => string;
  point: (n: bigint) => Bytes;
  scalar: (n: bigint) => string;
  chunks: (n: bigint) => GroupWire;
  group: (v: unknown) => bigint;
  num: (bytes: ArrayLike<number>) => bigint;
  /** A uniformly random nonzero scalar below Q. */
  coin: () => bigint;
  /** One short-lived source per ballot. Repeated values fail closed. */
  ballotCoins: () => () => bigint;
  cipher: (v: unknown) => Ciphertext;
  pow: (a: bigint, n: bigint) => bigint;
  P: bigint;
  Q: bigint;
  G: bigint;
}

const list = (x: unknown): x is unknown[] => Array.isArray(x);
const hex = (bytes: ArrayLike<number>) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (b: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const implementation: WebVerifier = (() => {
  "use strict";
  const { p, q, g } = SafeVoteExample;
  const P = BigInt("0x" + p),
    Q = BigInt("0x" + q),
    G = BigInt("0x" + g);
  function need(ok: unknown, code = "invalid-wire"): asserts ok {
    if (!ok) throw Error(code);
  }
  function arr(x: unknown, n: number): unknown[] {
    need(list(x) && x.length === n);
    return x;
  }
  function digits(s: unknown, n: number): string {
    need(typeof s === "string" && s.length === n * 2 && !/[^0-9a-f]/.test(s), "invalid-hex");
    return s;
  }
  function raw(s: unknown, n: number): Bytes {
    const pairs = digits(s, n).match(/../g);
    need(pairs, "invalid-hex");
    return Uint8Array.from(pairs, (b) => parseInt(b, 16));
  }
  const num = (bytes: ArrayLike<number>) => BigInt("0x" + hex(bytes));
  const fixed = (n: bigint | number, width: number) =>
    raw(n.toString(16).padStart(2 * width, "0"), width);
  const word = (n: number) => fixed(n, 4);
  const point = (n: bigint) => fixed(n, 512);
  const scalar = (n: bigint) => hex(fixed(n, 32));
  const scalarValue = (s: unknown) => num(raw(s, 32));
  const chunks = (n: bigint): GroupWire => [hex(point(n).slice(0, 256)), hex(point(n).slice(256))];
  function group(v: unknown): bigint {
    const [high, low] = arr(v, 2);
    return num(cat(raw(high, 256), raw(low, 256)));
  }
  function count(s: unknown, max: number): number {
    need(
      typeof s === "string" &&
        s.length > 0 &&
        s.length <= 10 &&
        !/[^0-9]/.test(s) &&
        (s.length === 1 || s[0] !== "0"),
      "invalid-decimal",
    );
    const n = Number(s);
    need(n <= max, "range-limit");
    return n;
  }
  function cat(...parts: Uint8Array[]): Bytes {
    const out = new Uint8Array(parts.reduce((sum, b) => sum + b.length, 0));
    let i = 0;
    for (const b of parts) {
      out.set(b, i);
      i += b.length;
    }
    return out;
  }
  function pow(a: bigint, n: bigint): bigint {
    let r = 1n;
    while (n > 0n) {
      if (n & 1n) r = (r * a) % P;
      a = (a * a) % P;
      n >>= 1n;
    }
    return r;
  }
  const member = (n: bigint) => n > 0n && n < P && pow(n, Q) === 1n;
  function cipher(v: unknown): Ciphertext {
    const [a, b] = arr(v, 2);
    return [group(a), group(b)];
  }
  function pair(v: unknown): ScalarPair {
    const [c, r] = arr(v, 2);
    return [scalarValue(c), scalarValue(r)];
  }
  function coin(): bigint {
    const bytes = new Uint8Array(32);
    try {
      // Rejection sampling preserves uniformity. Bound the loop so a broken
      // platform returning only zeros cannot hang the page.
      for (let attempt = 0; attempt < 8; attempt++) {
        crypto.getRandomValues(bytes);
        const n = num(bytes);
        if (n > 0n && n < Q) return n;
      }
    } catch {
      // Never forward platform exception text with a secret-bearing request.
      throw Error("invalid-randomness");
    } finally {
      bytes.fill(0);
    }
    throw Error("invalid-randomness");
  }
  function ballotCoins(): () => bigint {
    // Catch a stuck or cycling source even when it emits in-range scalars.
    // No election-wide state. This cannot establish unpredictability.
    const seen = new Set<bigint>();
    return () => {
      const n = coin();
      need(!seen.has(n), "invalid-randomness");
      seen.add(n);
      return n;
    };
  }
  function rsaBytes(s: unknown): Bytes {
    const b = raw(s, 256);
    need((b[0] ?? 0) >= 128 && (b[255] ?? 0) & 1, "invalid-election-keys");
    return b;
  }
  async function signed(modulus: unknown, message: BufferSource, signature: unknown) {
    const b = rsaBytes(modulus),
      sig = raw(signature, 256);
    const n = btoa(String.fromCharCode(...b))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n, e: "AQAB" },
      { name: "RSA-PSS", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, key, sig, message);
  }
  async function quorum(
    ws: readonly unknown[],
    message: BufferSource,
    sigs: unknown,
    error: string,
  ): Promise<void> {
    need(list(sigs) && sigs.length <= 4, "collection-limit");
    need(sigs.length >= 3, error);
    const seen = new Set<number>();
    for (const sig of sigs) {
      const [index, s] = arr(sig, 2);
      const i = count(index, 0xffffffff);
      need(i < ws.length && !seen.has(i) && (await signed(ws[i], message, s)), error);
      seen.add(i);
    }
  }
  return {
    arr,
    count,
    rsaBytes,
    signed,
    member,
    pair,
    quorum,
    sha,
    cat,
    word,
    raw,
    digits,
    hex,
    point,
    scalar,
    chunks,
    group,
    num,
    coin,
    ballotCoins,
    cipher,
    pow,
    P,
    Q,
    G,
  };
})();

declare global {
  var SafeVoteWeb: WebVerifier;
}
globalThis.SafeVoteWeb = implementation;
