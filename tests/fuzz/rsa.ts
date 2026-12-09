// Seeded 2048-bit RSA keys and RSASSA-PSS signatures in plain BigInt arithmetic.
// Node's key generation and its PSS salt come from system entropy, which would
// make a fuzz case impossible to reproduce. Nothing here is constant time or fit
// for a real key: every key is synthetic and derived from the fuzz seed.
import { createHash } from "node:crypto";
import type { Rng } from "./prng.ts";

/** A synthetic RSA key. `modulus` is the 256-byte public modulus in lowercase hex. */
export interface RsaKey {
  modulus: string;
  /** The two primes and the CRT exponents and coefficient, in lowercase hex. */
  p: string;
  q: string;
  dp: string;
  dq: string;
  qInverse: string;
}

/** How to depart from a correct RSASSA-PSS signature. An empty object departs nowhere. */
export interface PssTweak {
  /** Salt length in bytes instead of 32. */
  saltLength?: number;
  /** The final byte of the encoded message instead of 0xbc. */
  trailer?: number;
  /** Leave the top bit of the encoded message set. */
  topBit?: boolean;
  /** The separator between padding and salt instead of 0x01. */
  separator?: number;
  /** A nonzero byte inside the zero padding. */
  dirtyPadding?: boolean;
  /** Add the modulus to the signature, if the sum still fits in 256 bytes. */
  addModulus?: boolean;
}

const sha256 = (...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
};
const toBig = (hex: string): bigint => BigInt("0x" + hex);
const fromBytes = (bytes: Uint8Array): bigint => toBig(Buffer.from(bytes).toString("hex") || "0");
const toHex = (value: bigint, bytes: number): string => {
  const hex = value.toString(16);
  if (hex.length > 2 * bytes) throw Error("value-too-wide");
  return hex.padStart(2 * bytes, "0");
};
const toBytes = (value: bigint, bytes: number): Uint8Array<ArrayBuffer> =>
  new Uint8Array(Buffer.from(toHex(value, bytes), "hex"));

/** `base ** exponent mod modulus` by left-to-right square and multiply. */
export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  const b = base % modulus;
  for (const bit of exponent.toString(2)) {
    result = (result * result) % modulus;
    if (bit === "1") result = (result * b) % modulus;
  }
  return result % modulus;
}

/** The inverse of `value` modulo `modulus`, which must be coprime to it. */
export function modInverse(value: bigint, modulus: bigint): bigint {
  let [r0, r1] = [modulus, ((value % modulus) + modulus) % modulus];
  let [t0, t1] = [0n, 1n];
  while (r1 !== 0n) {
    const quotient = r0 / r1;
    [r0, r1] = [r1, r0 - quotient * r1];
    [t0, t1] = [t1, t0 - quotient * t1];
  }
  if (r0 !== 1n) throw Error("not-invertible");
  return ((t0 % modulus) + modulus) % modulus;
}

const smallPrimes: readonly number[] = (() => {
  const limit = 1 << 16,
    composite = new Uint8Array(limit),
    primes: number[] = [];
  for (let i = 3; i < limit; i += 2) {
    if (composite[i]) continue;
    primes.push(i);
    for (let j = i * i; j < limit; j += 2 * i) composite[j] = 1;
  }
  return primes;
})();

function millerRabin(n: bigint, rng: Rng, rounds: number): boolean {
  let d = n - 1n,
    twos = 0;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    twos++;
  }
  for (let round = 0; round < rounds; round++) {
    let x = modPow(2n + rng.bigBelow(n - 3n), d, n);
    if (x === 1n || x === n - 1n) continue;
    let composite = true;
    for (let i = 1; i < twos && composite; i++) {
      x = (x * x) % n;
      if (x === n - 1n) composite = false;
    }
    if (composite) return false;
  }
  return true;
}

// An odd probable prime of exactly `bits` bits with its two top bits set, so that
// a product of two of them always has its top bit set.
function prime(rng: Rng, bits: number): bigint {
  for (;;) {
    const start = rng.bits(bits) | (3n << BigInt(bits - 2)) | 1n;
    const residues = smallPrimes.map((p) => Number(start % BigInt(p)));
    for (let offset = 0; offset < 1 << 14; offset += 2) {
      if (smallPrimes.some((p, i) => ((residues[i] ?? 0) + offset) % p === 0)) continue;
      const n = start + BigInt(offset);
      if (n.toString(2).length !== bits) break;
      // The public exponent 65537 must be invertible modulo n - 1.
      if (n % 65537n === 1n || modPow(2n, n - 1n, n) !== 1n) continue;
      if (millerRabin(n, rng, 4)) return n;
    }
  }
}

/** A fresh synthetic key from the generator's stream. */
export function generateKey(rng: Rng): RsaKey {
  const p = prime(rng, 1024);
  let q = prime(rng, 1024);
  while (q === p) q = prime(rng, 1024);
  const d = modInverse(65537n, (p - 1n) * (q - 1n));
  return {
    modulus: toHex(p * q, 256),
    p: toHex(p, 128),
    q: toHex(q, 128),
    dp: toHex(d % (p - 1n), 128),
    dq: toHex(d % (q - 1n), 128),
    qInverse: toHex(modInverse(q, p), 128),
  };
}

/** The RSA private operation on a 256-byte block, by the Chinese remainder theorem. */
export function privateOperation(key: RsaKey, block: Uint8Array): bigint {
  const p = toBig(key.p),
    q = toBig(key.q),
    m = fromBytes(block);
  const m1 = modPow(m, toBig(key.dp), p),
    m2 = modPow(m, toBig(key.dq), q);
  // m2 may exceed m1 by more than p, so bring the difference into [0, p) first.
  const difference = (((m1 - m2) % p) + p) % p;
  return m2 + ((toBig(key.qInverse) * difference) % p) * q;
}

function mgf1(seed: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let counter = 0, done = 0; done < length; counter++) {
    const block = sha256(
      seed,
      Uint8Array.of(counter >>> 24, counter >>> 16, counter >>> 8, counter),
    );
    out.set(block.subarray(0, length - done), done);
    done += block.length;
  }
  return out;
}

/**
 * An RSASSA-PSS signature (SHA-256, MGF1-SHA-256) over `message`, in hex. The salt
 * is derived from the key and message, so signing the same message twice gives
 * the same bytes. `tweak` produces the listed malformed variants.
 */
export function signPss(key: RsaKey, message: Uint8Array, tweak: PssTweak = {}): string {
  const length = 256,
    saltLength = tweak.saltLength ?? 32;
  if (saltLength < 0 || saltLength > length - 34) throw Error("salt-too-long");
  const modulus = new Uint8Array(Buffer.from(key.modulus, "hex"));
  const salt = mgf1(sha256(new TextEncoder().encode("fuzz-salt"), modulus, message), saltLength);
  const digest = sha256(new Uint8Array(8), sha256(message), salt);
  const data = new Uint8Array(length - 33);
  if (tweak.dirtyPadding && data.length - saltLength > 2) data[1] = 1;
  data[data.length - saltLength - 1] = tweak.separator ?? 1;
  data.set(salt, data.length - saltLength);
  const mask = mgf1(digest, data.length);
  const encoded = new Uint8Array(length);
  for (const [i, byte] of data.entries()) encoded[i] = byte ^ (mask[i] ?? 0);
  encoded[0] = tweak.topBit ? (encoded[0] ?? 0) | 0x80 : (encoded[0] ?? 0) & 0x7f;
  encoded.set(digest, data.length);
  encoded[length - 1] = tweak.trailer ?? 0xbc;
  // An encoded message with its top bit set can exceed the modulus. Reduce it so
  // the signature is still the private operation on some block.
  const n = toBig(key.modulus);
  let signature = privateOperation(key, toBytes(fromBytes(encoded) % n, length));
  if (tweak.addModulus && signature + n < 1n << 2048n) signature += n;
  return toHex(signature, length);
}
