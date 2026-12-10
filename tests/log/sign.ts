// Synthetic signers for the log tests: seeded RSA keys, the signature types the
// tests sign with, and the wire form of a policy. Every key is derived from a
// seed and fit for nothing else.
import * as log from "../reference/log.ts";
import { modPow } from "../mod-pow.ts";
import { rngFor } from "../fuzz/prng.ts";
import { generateKey, modInverse, signPss, type PssTweak, type RsaKey } from "../fuzz/rsa.ts";
import { hex, unhex } from "./answer.ts";

const rsa = log.rsaPssSha256;
const encoder = new TextEncoder();

/** The signature types the tests sign with, and two the module cannot check. */
export const types: Readonly<
  Record<
    | "note"
    | "cosignature"
    | "subtree"
    | "hybridCosignature"
    | "hybridSubtree"
    | "mixed"
    | "ed25519Cosignature",
    log.SignatureType
  >
> = {
  note: log.customType("note", [rsa]),
  cosignature: log.customType("cosignature/v1", [rsa]),
  subtree: log.customType("subtree/v1", [rsa]),
  // Two keys and two signatures in one line: both must verify.
  hybridCosignature: log.customType("cosignature/v1", [rsa, rsa]),
  hybridSubtree: log.customType("subtree/v1", [rsa, rsa]),
  // One part that verifies and one the module cannot check: never accepted.
  mixed: log.customType("cosignature/v1", [rsa, log.ed25519]),
  ed25519Cosignature: { id: Uint8Array.of(0x04), form: "cosignature/v1", parts: [log.ed25519] },
};

// Two keys of one name with one key ID, 49ec70ff, found by search: 32 bytes that
// end in these numbers. A policy that names both would let one name and key ID
// stand for two keys.
const twinKey = (ending: number): log.VerifierKey => {
  const material = new Uint8Array(32);
  new DataView(material.buffer).setUint32(28, ending);
  return { type: types.ed25519Cosignature, material };
};

/** A signer whose two keys have one key ID. */
export const twins: log.Signer = {
  name: "witness.example/twins",
  keys: [twinKey(63848), twinKey(80986)],
};

/** The RSA key at a position of a seed's pool. Keys are made when first asked for. */
export type Pool = (index: number) => RsaKey;

/** The pool of synthetic RSA keys of a seed. */
export function keyPool(seed: number): Pool {
  const made = new Map<number, RsaKey>();
  return (index) => {
    const key = made.get(index) ?? generateKey(rngFor(seed, "log-key", index));
    made.set(index, key);
    return key;
  };
}

const wide = (value: bigint, bytes: number): string => value.toString(16).padStart(2 * bytes, "0");
const prime = (n: number): boolean => {
  for (let d = 3; d * d <= n; d += 2) if (n % d === 0) return false;
  return true;
};
const smallPrimes: readonly bigint[] = Array.from({ length: 1000 }, (_, i) => 2 * i + 3)
  .filter(prime)
  .map(BigInt);
const shortKeys = new Map<number, RsaKey>();

/**
 * The key of a seed whose modulus has 2047 bits: a prime of 1024 bits and one of
 * 1023. The arithmetic of a signature under it is in order, and a verifier must
 * refuse it all the same, because a key is a modulus of 2048 bits.
 */
export function shortKey(seed: number): RsaKey {
  const made = shortKeys.get(seed);
  if (made !== undefined) return made;
  const from = generateKey(rngFor(seed, "log-key", "short"));
  const rng = rngFor(seed, "log-key", "short", "prime");
  const p = BigInt(`0x${from.p}`);
  for (;;) {
    // The two top bits are set, so that the product has exactly 2047 bits.
    const q = rng.bits(1023) | (3n << 1021n) | 1n;
    // The public exponent 65537 must be invertible modulo q - 1.
    if (q % 65537n === 1n || smallPrimes.some((small) => q % small === 0n)) continue;
    if ([2n, 3n, 5n, 7n].some((base) => modPow(base, q - 1n, q) !== 1n)) continue;
    const d = modInverse(65537n, (p - 1n) * (q - 1n));
    const key = {
      modulus: wide(p * q, 256),
      p: from.p,
      q: wide(q, 128),
      dp: wide(d % (p - 1n), 128),
      dq: wide(d % (q - 1n), 128),
      qInverse: wide(modInverse(q, p), 128),
    };
    shortKeys.set(seed, key);
    return key;
  }
}

/**
 * Whether the platform's RSASSA-PSS accepts a signature. It takes a modulus of
 * any size, where the log takes one of 2048 bits alone.
 */
export async function platformAccepts(
  key: RsaKey,
  message: log.Bytes,
  signature: log.Bytes,
): Promise<boolean> {
  const imported = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: Buffer.from(key.modulus, "hex").toString("base64url"), e: "AQAB" },
    { name: "RSA-PSS", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, imported, signature, message);
}

/** A verifier key with the private key of each part that has one. */
export interface Secret {
  readonly key: log.VerifierKey;
  readonly parts: readonly (RsaKey | undefined)[];
}

/**
 * A key of a type: `take` gives the RSA key of each RSA part, and a part of
 * another scheme gets the bytes `filler` gives for a public key.
 */
export function secretOf(
  type: log.SignatureType,
  take: () => RsaKey,
  filler: (length: number) => Uint8Array,
): Secret {
  const parts = type.parts.map((part) => (part === rsa ? take() : undefined));
  const material = Buffer.concat(
    type.parts.map((part, i) => {
      const key = parts[i];
      return key === undefined ? filler(part.keyBytes) : unhex(key.modulus);
    }),
  );
  return { key: { type, material: new Uint8Array(material) }, parts };
}

/** The signature of one part of a key over a message. A part with no private key signs with zero bytes. */
function partSignature(
  secret: Secret,
  part: number,
  message: Uint8Array,
  tweak: PssTweak | undefined,
): log.Bytes {
  const key = secret.parts[part];
  const scheme = secret.key.type.parts[part];
  return key === undefined || scheme !== rsa
    ? new Uint8Array(scheme?.signatureBytes ?? 0)
    : unhex(signPss(key, message, tweak));
}

/**
 * The signatures of the parts of a key over a message, side by side: what
 * follows the key ID in a line, after the time if the type has one.
 */
export function signatureOver(
  secret: Secret,
  message: Uint8Array,
  tweaks: readonly (PssTweak | undefined)[] = [],
): log.Bytes {
  return new Uint8Array(
    Buffer.concat(
      secret.key.type.parts.map((_, part) => partSignature(secret, part, message, tweaks[part])),
    ),
  );
}

/**
 * The signature line of a key over the checkpoint whose text is `text`. A tweak
 * departs from a correct signature in the part it is given for.
 */
export function lineBy(
  name: string,
  secret: Secret,
  text: Uint8Array,
  time?: number,
  tweaks: readonly (PssTweak | undefined)[] = [],
): Promise<log.NoteLine> {
  return log.signLine(
    name,
    secret.key,
    text,
    (part, message) => Promise.resolve(partSignature(secret, part, message, tweaks[part])),
    time,
  );
}

/** A signer: its name and its keys with their private parts. */
export interface Party {
  readonly name: string;
  readonly secrets: readonly Secret[];
}

/** The signer a policy names for a party. */
export const signerOf = (party: Party): log.Signer => ({
  name: party.name,
  keys: party.secrets.map((secret) => secret.key),
});

const text = (value: string): string => hex(encoder.encode(value));

/** A signature type as a request carries it. */
export const wireType = (type: log.SignatureType): unknown => [
  hex(type.id),
  type.form,
  type.parts.map((part) => part.name),
];

/** A signer as a request carries it. */
export const wireSigner = (signer: log.Signer): unknown => [
  text(signer.name),
  signer.keys.map((key) => [hex(key.type.id), hex(key.material)]),
];

/** The types of the keys of a policy, each once, in order of first use. */
export function typesOf(policy: log.Policy): log.SignatureType[] {
  const seen = new Map<string, log.SignatureType>();
  for (const signer of [policy.log, ...policy.witnesses])
    for (const key of signer.keys)
      if (!seen.has(hex(key.type.id))) seen.set(hex(key.type.id), key.type);
  return [...seen.values()];
}

/** A policy as a request carries it, with the types of its keys. */
export const wirePolicy = (
  policy: log.Policy,
  known: readonly log.SignatureType[] = typesOf(policy),
): unknown => [
  text(policy.origin),
  known.map(wireType),
  wireSigner(policy.log),
  policy.witnesses.map(wireSigner),
  String(policy.threshold),
];
