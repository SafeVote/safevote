// ECDSA over P-256, P-384 and P-521 (FIPS 186-5) of SafeVote/Sig against the published cases
// and Node. A signature has two encodings and each is its own type: `ecdsa:` takes the
// fixed-width r ‖ s and `ecdsa-der:` the DER Ecdsa-Sig-Value.
//
// Node differs from the Lean types in one point, which the oracle below states: OpenSSL also
// reads a public key in the hybrid form, 06 or 07 before x and y.
import { generateKeyPairSync, sign } from "node:crypto";
import type { Rng } from "../fuzz/prng.ts";
import {
  ascii,
  bigEndian,
  common,
  concat,
  contextGiven,
  fromBigEndian,
  known,
  lacking,
  memo,
  nodeKey,
  nodeVerify,
  signatureTarget,
  someMessage,
  split,
  type Case,
  type Edit,
  type Pair,
  type Signed,
  type Suite,
} from "./harness.ts";

export interface Curve {
  name: "p256" | "p384" | "p521";
  node: "prime256v1" | "secp384r1" | "secp521r1";
  /** The length in bytes of a field element, and of r and of s in the fixed-width form. */
  field: number;
  /** The field and the order of the group (SP 800-186, Section 3.2.1). */
  p: bigint;
  n: bigint;
  /** The hash function the curve is paired with where nothing else is said. */
  hash: string;
}
export const curves: readonly Curve[] = [
  {
    name: "p256",
    node: "prime256v1",
    field: 32,
    p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn,
    n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
    hash: "sha256",
  },
  {
    name: "p384",
    node: "secp384r1",
    field: 48,
    p: 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffffn,
    n: 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973n,
    hash: "sha384",
  },
  {
    name: "p521",
    node: "secp521r1",
    field: 66,
    p: 0x1ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffn,
    n: 0x1fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409n,
    hash: "sha512",
  },
];
const hashNames = ["sha256", "sha384", "sha512"];
/** What makes an encoding of r and s something other than the one DER encoding. */
const flaws = [
  "a length in the long form",
  "a zero byte before r",
  "r without the zero byte that keeps it positive",
  "one byte more inside",
  "one byte after the end",
  "an indefinite length",
] as const;
export type Flaw = (typeof flaws)[number];
const empty = new Uint8Array(0);
const octets = (...values: number[]): Uint8Array => Uint8Array.from(values);

export const ecdsaPair = (curve: Curve): Pair =>
  split(generateKeyPairSync("ec", { namedCurve: curve.node }), 1 + 2 * curve.field);
export const ecdsaSign = (pair: Pair, hash: string, M: Uint8Array, der: boolean): Uint8Array =>
  sign(hash, M, { key: pair.privateKey, dsaEncoding: der ? "der" : "ieee-p1363" });
const spare = memo(ecdsaPair);
const pool = memo((curve: Curve) => Array.from({ length: 4 }, () => ecdsaPair(curve)));
/** How often Node accepted a signature under a key in the hybrid form, by curve. */
const hybrid = new Map<Curve, number>();

export function ecdsaVerify(
  curve: Curve,
  hash: string,
  der: boolean,
  pk: Uint8Array,
  M: Uint8Array,
  sig: Uint8Array,
): boolean {
  if (pk.length !== 1 + 2 * curve.field) return false;
  const key = nodeKey(spare(curve).spki, pk);
  if (key === undefined) return false;
  const accepted = nodeVerify(hash, key, M, sig, { dsaEncoding: der ? "der" : "ieee-p1363" });
  if (accepted && pk[0] !== 4) hybrid.set(curve, (hybrid.get(curve) ?? 0) + 1);
  return accepted && pk[0] === 4;
}

const minimal = (value: bigint): Uint8Array => {
  const digits = value.toString(16);
  return Buffer.from(digits.length % 2 === 0 ? digits : `0${digits}`, "hex");
};
/** Whether DER puts a zero byte before the digits of a number to keep it positive. */
const needsZero = (value: bigint): boolean => (minimal(value)[0] ?? 0) >= 0x80;

/** A DER INTEGER, with `zeros` bytes more than DER has before its digits, or one less. */
function integer(value: bigint, zeros: number): Uint8Array {
  const before = Math.max(0, (needsZero(value) ? 1 : 0) + zeros);
  const content = concat(new Uint8Array(before), minimal(value));
  return concat(octets(0x02, content.length), content);
}

/** The DER Ecdsa-Sig-Value of r and s, or an encoding of them that has a flaw. */
export function derOf(r: bigint, s: bigint, flaw?: Flaw): Uint8Array {
  const first =
    flaw === "a zero byte before r"
      ? 1
      : flaw === "r without the zero byte that keeps it positive"
        ? -1
        : 0;
  const content = concat(
    integer(r, first),
    integer(s, 0),
    flaw === "one byte more inside" ? octets(0) : empty,
  );
  const long = content.length >= 128;
  if (flaw === "an indefinite length") return concat(octets(0x30, 0x80), content, octets(0, 0));
  if (flaw === "a length in the long form")
    return concat(
      long ? octets(0x30, 0x82, 0, content.length) : octets(0x30, 0x81, content.length),
      content,
    );
  return concat(
    long ? octets(0x30, 0x81, content.length) : octets(0x30, content.length),
    content,
    flaw === "one byte after the end" ? octets(0) : empty,
  );
}

/** r and s of a DER Ecdsa-Sig-Value that is known to be well formed. */
export function rsOfDer(der: Uint8Array): [bigint, bigint] {
  let at = der[1] === 0x81 ? 3 : 2;
  const read = (): bigint => {
    const length = der[at + 1] ?? 0;
    const value = fromBigEndian(der.subarray(at + 2, at + 2 + length));
    at += 2 + length;
    return value;
  };
  const r = read();
  return [r, read()];
}

export const fixedOf = (curve: Curve, r: bigint, s: bigint): Uint8Array =>
  concat(bigEndian(r, curve.field), bigEndian(s, curve.field));
export const rsOfFixed = (curve: Curve, sig: Uint8Array): [bigint, bigint] => [
  fromBigEndian(sig.subarray(0, curve.field)),
  fromBigEndian(sig.subarray(curve.field)),
];

const isDer = (signed: Signed): boolean => signed.type.startsWith("ecdsa-der:");
const rsOf = (curve: Curve, signed: Signed): [bigint, bigint] =>
  isDer(signed) ? rsOfDer(signed.sig) : rsOfFixed(curve, signed.sig);
const encoded = (curve: Curve, signed: Signed, r: bigint, s: bigint): Uint8Array =>
  isDer(signed) ? derOf(r, s) : fixedOf(curve, r, s);

/** The point of a key in an encoding other than the uncompressed one, or another point. */
function reshaped(curve: Curve, rng: Rng, pk: Uint8Array): Uint8Array {
  const x = pk.subarray(1, 1 + curve.field);
  const y = pk.subarray(1 + curve.field);
  const odd = (y[y.length - 1] ?? 0) & 1;
  const beyond = fromBigEndian(x) + curve.p;
  const choice = rng.below(6);
  if (choice === 0) return concat(octets(2 + odd), x);
  if (choice === 1) return concat(octets(6 + odd), x, y);
  if (choice === 2) return concat(octets(7 - odd), x, y);
  if (choice === 3) return concat(octets(0), x, y);
  if (choice === 4) return concat(octets(4), x, bigEndian(curve.p - fromBigEndian(y), curve.field));
  // x + p is the same field element as x, written with a number that is not below p. It
  // fits the bytes of P-521 only; for the other two curves this is p itself.
  return concat(
    octets(4),
    bigEndian(beyond >> BigInt(8 * curve.field) === 0n ? beyond : curve.p, curve.field),
    y,
  );
}

function base(curve: Curve, rng: Rng): Signed {
  const pair = rng.pick(pool(curve));
  const hash = rng.chance(3, 5) ? curve.hash : rng.pick(hashNames);
  const der = rng.chance(1, 2);
  const M = someMessage(rng);
  return {
    type: `${der ? "ecdsa-der" : "ecdsa"}:${curve.name}:${hash}`,
    pk: pair.pk,
    M,
    sig: ecdsaSign(pair, hash, M, der),
    ctx: empty,
  };
}

const edits = (curve: Curve): Edit[] => [
  ...common,
  contextGiven,
  {
    name: "second signature (r, n − s)",
    weight: 3,
    apply: (_rng, s) => {
      const [r, v] = rsOf(curve, s);
      return { ...s, sig: encoded(curve, s, r, curve.n - v) };
    },
  },
  {
    name: "r or s out of range",
    weight: 3,
    apply: (rng, s) => {
      const [r, v] = rsOf(curve, s);
      const [r2, s2] = rng.pick<[bigint, bigint]>([
        [0n, v],
        [r, 0n],
        [curve.n, v],
        [r, curve.n],
        [r + curve.n, v],
        [r, v + curve.n],
      ]);
      return { ...s, sig: encoded(curve, s, r2, s2) };
    },
  },
  {
    name: "signature in the form of the other type",
    weight: 2,
    apply: (_rng, s) => {
      const [r, v] = rsOf(curve, s);
      return { ...s, sig: isDer(s) ? fixedOf(curve, r, v) : derOf(r, v) };
    },
  },
  {
    name: "DER with a flaw",
    weight: 3,
    apply: (rng, s) => {
      const [r, v] = rsOf(curve, s);
      const flaw = rng.pick(flaws.filter((f) => f !== flaws[2] || needsZero(r)));
      return { ...s, type: s.type.replace(/^ecdsa:/, "ecdsa-der:"), sig: derOf(r, v, flaw) };
    },
  },
  {
    name: "other hash function",
    weight: 1,
    apply: (rng, s) => {
      const [form = "", name = "", hash = ""] = s.type.split(":");
      return { ...s, type: `${form}:${name}:${rng.pick(hashNames.filter((h) => h !== hash))}` };
    },
  },
  {
    name: "key in another form",
    weight: 3,
    apply: (rng, s) => ({ ...s, pk: reshaped(curve, rng, s.pk) }),
  },
  { name: "other key", weight: 2, apply: (_rng, s) => ({ ...s, pk: spare(curve).pk }) },
];

function oracle(signed: Signed): boolean {
  const [form = "", name = "", hash = ""] = signed.type.split(":");
  const curve = curves.find((candidate) => candidate.name === name);
  if (curve === undefined || !hashNames.includes(hash)) return false;
  if (form !== "ecdsa" && form !== "ecdsa-der") return false;
  // ECDSA has no context: the Lean types refuse every context but the empty one.
  if (signed.ctx.length !== 0) return false;
  return ecdsaVerify(curve, hash, form === "ecdsa-der", signed.pk, signed.M, signed.sig);
}

function knownCases(curve: Curve, rng: Rng): Case[] {
  const pair = rng.pick(pool(curve));
  const M = someMessage(rng);
  // A signature whose r has its highest bit set, so that every flaw below is one.
  let [r, v] = [0n, 0n];
  while (!needsZero(r)) [r, v] = rsOfFixed(curve, ecdsaSign(pair, curve.hash, M, false));
  const fixed = (r2: bigint, s2: bigint): Signed => ({
    type: `ecdsa:${curve.name}:${curve.hash}`,
    pk: pair.pk,
    M,
    sig: fixedOf(curve, r2, s2),
    ctx: empty,
  });
  const der = (sig: Uint8Array): Signed => ({
    ...fixed(r, v),
    type: `ecdsa-der:${curve.name}:${curve.hash}`,
    sig,
  });
  const x = pair.pk.subarray(1, 1 + curve.field);
  const y = pair.pk.subarray(1 + curve.field);
  const odd = (y[y.length - 1] ?? 0) & 1;
  return [
    known("fixed-width r ‖ s", true, fixed(r, v)),
    known("DER", true, der(derOf(r, v))),
    known("the second signature (r, n − s), fixed width", true, fixed(r, curve.n - v)),
    known("the second signature (r, n − s), DER", true, der(derOf(r, curve.n - v))),
    known("r = 0", false, fixed(0n, v)),
    known("s = 0", false, fixed(r, 0n)),
    known("r = n", false, fixed(curve.n, v)),
    known("s = n", false, fixed(r, curve.n)),
    known("r = n, DER", false, der(derOf(curve.n, v))),
    known("s + n, DER", false, der(derOf(r, v + curve.n))),
    known("DER bytes under the fixed-width type", false, { ...fixed(r, v), sig: derOf(r, v) }),
    known("fixed-width bytes under the DER type", false, der(fixedOf(curve, r, v))),
    ...flaws.map((flaw) => known(`DER with ${flaw}`, false, der(derOf(r, v, flaw)))),
    known("the key compressed", false, { ...fixed(r, v), pk: concat(octets(2 + odd), x) }),
    known("the key in the hybrid form", false, {
      ...fixed(r, v),
      pk: concat(octets(6 + odd), x, y),
    }),
    known("a key that is not on the curve", false, {
      ...fixed(r, v),
      pk: concat(octets(4), x, y.subarray(0, -1), octets((y[y.length - 1] ?? 0) ^ 1)),
    }),
    known("the point at infinity", false, { ...fixed(r, v), pk: octets(0) }),
    known("a context", false, { ...fixed(r, v), ctx: ascii("sv2") }),
  ];
}

export const ecdsa: Suite = {
  files: ["ecdsa-wycheproof.txt.gz"],
  targets: curves.map((curve) =>
    signatureTarget({
      name: `ecdsa-${curve.name}`,
      unavailable: () =>
        lacking(`ECDSA over ${curve.node}`, () => {
          const pair = spare(curve);
          const sig = ecdsaSign(pair, curve.hash, ascii("probe"), false);
          return ecdsaVerify(curve, curve.hash, false, pair.pk, ascii("probe"), sig);
        }),
      claims: (type) =>
        type.startsWith(`ecdsa:${curve.name}:`) || type.startsWith(`ecdsa-der:${curve.name}:`),
      base: (rng) => base(curve, rng),
      edits: edits(curve),
      oracle,
      known: (rng) => knownCases(curve, rng),
      remarks: () => [
        `${hybrid.get(curve) ?? 0} of them under a key in the hybrid form: Node accepts, the Lean types refuse the key`,
      ],
    }),
  ),
};
