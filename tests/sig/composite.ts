// Composite ML-DSA with ECDSA (RFC 10073) of SafeVote/Sig, and the type of three parts that
// adds SLH-DSA, against the test vectors of the RFC and against Node.
//
// Node has no composite. The oracle below puts one together as Section 3.3 of the RFC says,
// from Node's ML-DSA, ECDSA and SLH-DSA: the message representative
// M' = Prefix ‖ Label ‖ len(ctx) ‖ ctx ‖ PH(M), the lattice part verified over M' with the
// label as its context, the curve part over M'. The vectors of the RFC run through this
// oracle as well as through Lean, so the two readings of the RFC check each other.
//
// A composite has two types here, as ECDSA has: `composite:` takes the curve part as
// fixed-width r ‖ s, which is what a record carries, and `composite-der:` takes it as DER,
// which is what the RFC carries.
import { createHash } from "node:crypto";
import type { Rng } from "../fuzz/prng.ts";
import {
  curves,
  derOf,
  ecdsaPair,
  ecdsaSign,
  ecdsaVerify,
  fixedOf,
  rsOfDer,
  rsOfFixed,
  type Curve,
} from "./ecdsa.ts";
import {
  ascii,
  common,
  concat,
  contextEdits,
  flipped,
  known,
  memo,
  same,
  signatureTarget,
  signedOf,
  someContext,
  someMessage,
  vectorFile,
  type Case,
  type Edit,
  type Pair,
  type Signed,
  type Suite,
} from "./harness.ts";
import {
  mlDsaLacking,
  mlDsaPair,
  mlDsaSets,
  mlDsaSign,
  mlDsaVerify,
  type MlDsaSet,
} from "./ml_dsa.ts";
import {
  basesFor,
  slhDsaLacking,
  slhDsaPair,
  slhDsaSets,
  slhDsaSign,
  slhDsaVerify,
  type SlhDsaSet,
} from "./slh_dsa.ts";

/** A composite of RFC 10073, Section 6: its label, its prehash and its two components. The
    curve part is ECDSA with the hash function of its curve. */
interface Algorithm {
  name: string;
  label: string;
  ph: "sha256" | "sha512";
  mlDsa: MlDsaSet;
  curve: Curve;
}
interface Keys {
  mlDsa: Pair;
  ecdsa: Pair;
  slhDsa: Pair | undefined;
}

function need<Item>(item: Item | undefined): Item {
  if (item === undefined) throw Error("missing-parameter-set");
  return item;
}
const [mlDsa44, mlDsa65, mlDsa87] = [need(mlDsaSets[0]), need(mlDsaSets[1]), need(mlDsaSets[2])];
const [p256, p384, p521] = [need(curves[0]), need(curves[1]), need(curves[2])];
const algorithms: readonly Algorithm[] = [
  {
    name: "mldsa44-ecdsa-p256-sha256",
    label: "COMPSIG-MLDSA44-ECDSA-P256-SHA256",
    ph: "sha256",
    mlDsa: mlDsa44,
    curve: p256,
  },
  {
    name: "mldsa65-ecdsa-p256-sha512",
    label: "COMPSIG-MLDSA65-ECDSA-P256-SHA512",
    ph: "sha512",
    mlDsa: mlDsa65,
    curve: p256,
  },
  {
    name: "mldsa65-ecdsa-p384-sha512",
    label: "COMPSIG-MLDSA65-ECDSA-P384-SHA512",
    ph: "sha512",
    mlDsa: mlDsa65,
    curve: p384,
  },
  {
    name: "mldsa87-ecdsa-p384-sha512",
    label: "COMPSIG-MLDSA87-ECDSA-P384-SHA512",
    ph: "sha512",
    mlDsa: mlDsa87,
    curve: p384,
  },
  {
    name: "mldsa87-ecdsa-p521-sha512",
    label: "COMPSIG-MLDSA87-ECDSA-P521-SHA512",
    ph: "sha512",
    mlDsa: mlDsa87,
    curve: p521,
  },
];
/** The two types of the record format: this composite, and it with this third part. */
const recordAlgorithm = need(algorithms[2]);
const recordThird = need(slhDsaSets[1]);
const prefix = ascii("CompositeAlgorithmSignatures2025");
const empty = new Uint8Array(0);

/** RFC 10073, Section 3.3, step 3: the message representative M'. */
function representative(algorithm: Algorithm, M: Uint8Array, ctx: Uint8Array): Uint8Array {
  const digest = createHash(algorithm.ph).update(M).digest();
  return concat(prefix, ascii(algorithm.label), Uint8Array.of(ctx.length & 0xff), ctx, digest);
}

const isDer = (signed: Signed): boolean => signed.type.startsWith("composite-der:");
/** Where the curve part of a signature ends: at the end in the DER form, after r and s else. */
const curveEnd = (algorithm: Algorithm, signed: Signed): number =>
  isDer(signed) ? signed.sig.length : algorithm.mlDsa.sig + 2 * algorithm.curve.field;
/** The lattice part, the curve part and what comes after them. */
const parts = (algorithm: Algorithm, signed: Signed): [Uint8Array, Uint8Array, Uint8Array] => [
  signed.sig.subarray(0, algorithm.mlDsa.sig),
  signed.sig.subarray(algorithm.mlDsa.sig, curveEnd(algorithm, signed)),
  signed.sig.subarray(curveEnd(algorithm, signed)),
];

/** What a type names, or undefined if it names nothing. */
function shape(type: string): { algorithm: Algorithm; third: SlhDsaSet | undefined } | undefined {
  const [form = "", name = "", last] = type.split(":");
  const algorithm = algorithms.find((candidate) => candidate.name === name);
  const third = slhDsaSets.find((candidate) => candidate.name === last);
  if (algorithm === undefined) return undefined;
  if (form === "composite-slh") return third === undefined ? undefined : { algorithm, third };
  const two = (form === "composite" || form === "composite-der") && last === undefined;
  return two ? { algorithm, third: undefined } : undefined;
}

function oracle(signed: Signed): boolean {
  const named = shape(signed.type);
  if (named === undefined || signed.ctx.length > 255) return false;
  const { algorithm, third } = named;
  const { mlDsa, curve } = algorithm;
  if ((third === undefined) !== (signed.second === undefined)) return false;
  const point = 1 + 2 * curve.field;
  if (signed.pk.length !== mlDsa.pk + point + 2 * (third?.n ?? 0)) return false;
  // The record's form has one length. In the form of the RFC the curve part is whatever
  // follows the lattice part.
  const whole = mlDsa.sig + 2 * curve.field + (third?.sig ?? 0);
  if (isDer(signed) ? signed.sig.length < mlDsa.sig : signed.sig.length !== whole) return false;
  const Mr = representative(algorithm, signed.M, signed.ctx);
  const [lattice, curvePart, rest] = parts(algorithm, signed);
  const keyOfCurve = signed.pk.subarray(mlDsa.pk, mlDsa.pk + point);
  return (
    mlDsaVerify(mlDsa, signed.pk.subarray(0, mlDsa.pk), Mr, lattice, ascii(algorithm.label)) &&
    ecdsaVerify(curve, curve.hash, isDer(signed), keyOfCurve, Mr, curvePart) &&
    (third === undefined ||
      slhDsaVerify(third, signed.pk.subarray(mlDsa.pk + point), Mr, rest, signed.second ?? empty))
  );
}

/** The keys that made a signed message, for the edits that sign a part anew. */
const keysOf = new WeakMap<Signed, Keys>();
const keyPair = (algorithm: Algorithm, third?: SlhDsaSet): Keys => ({
  mlDsa: mlDsaPair(algorithm.mlDsa),
  ecdsa: ecdsaPair(algorithm.curve),
  slhDsa: third === undefined ? undefined : slhDsaPair(third),
});
const pool = memo((algorithm: Algorithm) => Array.from({ length: 3 }, () => keyPair(algorithm)));
const spare = memo((algorithm: Algorithm) => keyPair(algorithm, recordThird));
const keyBytes = (keys: Keys): Uint8Array =>
  concat(keys.mlDsa.pk, keys.ecdsa.pk, keys.slhDsa?.pk ?? empty);

/** A composite signature as Section 3.2 of the RFC makes it, in either form. */
function signedBy(
  algorithm: Algorithm,
  keys: Keys,
  der: boolean,
  M: Uint8Array,
  ctx: Uint8Array,
): Signed {
  const Mr = representative(algorithm, M, ctx);
  const lattice = mlDsaSign(keys.mlDsa, Mr, ascii(algorithm.label));
  const signed = {
    type: `${der ? "composite-der" : "composite"}:${algorithm.name}`,
    pk: concat(keys.mlDsa.pk, keys.ecdsa.pk),
    M,
    sig: concat(lattice, ecdsaSign(keys.ecdsa, algorithm.curve.hash, Mr, der)),
    ctx,
  };
  keysOf.set(signed, keys);
  return signed;
}

/** Sign several test messages under a single two-part row key. */
export function recordSigner(): (message: Uint8Array, context: Uint8Array) => Signed {
  const keys = keyPair(recordAlgorithm);
  return (message, context) => signedBy(recordAlgorithm, keys, false, message, context);
}

/** The record's composite followed by an SLH-DSA signature of the same message
    representative under a context of its own. */
function signedByThree(
  algorithm: Algorithm,
  third: SlhDsaSet,
  keys: Keys,
  M: Uint8Array,
  ctx: Uint8Array,
  second: Uint8Array,
): Signed {
  const two = signedBy(algorithm, keys, false, M, ctx);
  const last = slhDsaSign(need(keys.slhDsa), representative(algorithm, M, ctx), second);
  const signed = {
    ...two,
    type: `composite-slh:${algorithm.name}:${third.name}`,
    pk: keyBytes(keys),
    sig: concat(two.sig, last),
    second,
  };
  keysOf.set(signed, keys);
  return signed;
}

/** Ephemeral key for a generated synthetic election. Only public bytes
 * and a signing closure leave this harness. */
export function fixtureKey(record = false): {
  pk: Uint8Array;
  sign: ReturnType<typeof recordSigner>;
} {
  const keys = keyPair(recordAlgorithm, record ? recordThird : undefined);
  return {
    pk: keyBytes(keys),
    sign: (message, context) =>
      record
        ? signedByThree(
            recordAlgorithm,
            recordThird,
            keys,
            message,
            context,
            ascii("mldsa65-p384-slh192s"),
          )
        : signedBy(recordAlgorithm, keys, false, message, context),
  };
}

/** A copy whose lattice part or curve part is made anew by the keys that signed it. */
function remade(
  algorithm: Algorithm,
  signed: Signed,
  make: (keys: Keys, Mr: Uint8Array) => { lattice?: Uint8Array; curve?: Uint8Array },
): Signed {
  const keys = keysOf.get(signed);
  if (keys === undefined) return signed;
  const [lattice, curvePart, rest] = parts(algorithm, signed);
  const made = make(keys, representative(algorithm, signed.M, signed.ctx));
  return { ...signed, sig: concat(made.lattice ?? lattice, made.curve ?? curvePart, rest) };
}

/** A copy whose curve part is the second signature (r, n − s), in the same form. */
function mirrored(algorithm: Algorithm, signed: Signed): Signed {
  const { curve } = algorithm;
  const [lattice, curvePart, rest] = parts(algorithm, signed);
  const [r, s] = isDer(signed) ? rsOfDer(curvePart) : rsOfFixed(curve, curvePart);
  const other = isDer(signed) ? derOf(r, curve.n - s) : fixedOf(curve, r, curve.n - s);
  return { ...signed, sig: concat(lattice, other, rest) };
}

/** The edits of the parts of a composite of two. */
function partEdits(algorithm: Algorithm): Edit[] {
  const { mlDsa, curve } = algorithm;
  const label = ascii(algorithm.label);
  const otherMessage = (rng: Rng, s: Signed): Uint8Array =>
    representative(algorithm, flipped(rng, s.M), s.ctx);
  return [
    {
      name: "lattice part bit",
      weight: 4,
      apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, 0, mlDsa.sig) }),
    },
    {
      name: "curve part bit",
      weight: 4,
      apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, mlDsa.sig, curveEnd(algorithm, s)) }),
    },
    {
      name: "curve part second signature (r, n − s)",
      weight: 3,
      apply: (_rng, s) => mirrored(algorithm, s),
    },
    {
      name: "curve part in the form of the other type",
      weight: 2,
      apply: (_rng, s) => {
        const [lattice, curvePart, rest] = parts(algorithm, s);
        const other = isDer(s)
          ? fixedOf(curve, ...rsOfDer(curvePart))
          : derOf(...rsOfFixed(curve, curvePart));
        return { ...s, sig: concat(lattice, other, rest) };
      },
    },
    {
      name: "lattice part: the message itself signed, as a standalone key signs",
      weight: 2,
      apply: (_rng, s) =>
        remade(algorithm, s, (keys) => ({ lattice: mlDsaSign(keys.mlDsa, s.M, s.ctx) })),
    },
    {
      name: "lattice part: signed without the label",
      weight: 1,
      apply: (_rng, s) =>
        remade(algorithm, s, (keys, Mr) => ({ lattice: mlDsaSign(keys.mlDsa, Mr, empty) })),
    },
    {
      name: "lattice part of another message",
      weight: 2,
      apply: (rng, s) =>
        remade(algorithm, s, (keys) => ({
          lattice: mlDsaSign(keys.mlDsa, otherMessage(rng, s), label),
        })),
    },
    {
      name: "curve part: the message itself signed, as a standalone key signs",
      weight: 2,
      apply: (_rng, s) =>
        remade(algorithm, s, (keys) => ({
          curve: ecdsaSign(keys.ecdsa, curve.hash, s.M, isDer(s)),
        })),
    },
    {
      name: "curve part of another message",
      weight: 2,
      apply: (rng, s) =>
        remade(algorithm, s, (keys) => ({
          curve: ecdsaSign(keys.ecdsa, curve.hash, otherMessage(rng, s), isDer(s)),
        })),
    },
    {
      name: "lattice part by another key",
      weight: 1,
      apply: (_rng, s) =>
        remade(algorithm, s, (_keys, Mr) => ({
          lattice: mlDsaSign(spare(algorithm).mlDsa, Mr, label),
        })),
    },
    {
      name: "curve part by another key",
      weight: 1,
      apply: (_rng, s) =>
        remade(algorithm, s, (_keys, Mr) => ({
          curve: ecdsaSign(spare(algorithm).ecdsa, curve.hash, Mr, isDer(s)),
        })),
    },
  ];
}

function edits(algorithm: Algorithm): Edit[] {
  const { mlDsa } = algorithm;
  return [
    ...common,
    ...contextEdits,
    ...partEdits(algorithm),
    {
      name: "bytes under the other type",
      weight: 2,
      apply: (_rng, s) => ({
        ...s,
        type: `${isDer(s) ? "composite" : "composite-der"}:${algorithm.name}`,
      }),
    },
    {
      name: "parts in the other order",
      weight: 1,
      apply: (_rng, s) => {
        const [lattice, curvePart] = parts(algorithm, s);
        return { ...s, sig: concat(curvePart, lattice) };
      },
    },
    {
      name: "keys in the other order",
      weight: 1,
      apply: (_rng, s) => ({
        ...s,
        pk: concat(s.pk.subarray(mlDsa.pk), s.pk.subarray(0, mlDsa.pk)),
      }),
    },
    {
      name: "other key",
      weight: 1,
      apply: (_rng, s) => {
        const other = spare(algorithm);
        return { ...s, pk: concat(other.mlDsa.pk, other.ecdsa.pk) };
      },
    },
  ];
}

function threeEdits(algorithm: Algorithm, third: SlhDsaSet): Edit[] {
  const end = algorithm.mlDsa.sig + 2 * algorithm.curve.field;
  return [
    ...common,
    ...contextEdits,
    ...partEdits(algorithm),
    {
      name: "hash-based part bit",
      weight: 6,
      apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, end, s.sig.length) }),
    },
    {
      name: "context of the hash-based part",
      weight: 4,
      apply: (rng, s) => {
        const before = s.second ?? empty;
        const other = rng.chance(1, 2) ? flipped(rng, before) : someContext(rng);
        return { ...s, second: same(other, before) ? concat(other, rng.bytes(1)) : other };
      },
    },
    {
      name: "hash-based part left out",
      weight: 1,
      apply: (_rng, s) => ({ ...s, sig: s.sig.subarray(0, end) }),
    },
    {
      name: "bytes under the type of two parts",
      weight: 1,
      apply: (_rng, s) => ({
        type: `composite:${algorithm.name}`,
        pk: s.pk,
        M: s.M,
        sig: s.sig,
        ctx: s.ctx,
      }),
    },
    {
      name: "parts in another order",
      weight: 1,
      apply: (_rng, s) => {
        const [lattice, curvePart, rest] = parts(algorithm, s);
        return { ...s, sig: concat(lattice, rest, curvePart) };
      },
    },
    {
      name: "other key",
      weight: 1,
      apply: (_rng, s) => ({ ...s, pk: keyBytes(spare(algorithm)) }),
    },
    {
      name: "other third parameter set",
      weight: 1,
      apply: (rng, s) => {
        const other = rng.pick(slhDsaSets.filter((candidate) => candidate !== third));
        return { ...s, type: `composite-slh:${algorithm.name}:${other.name}` };
      },
    },
  ];
}

/** The vectors of the RFC for one composite, read under the record's type. */
function fromVectors(algorithm: Algorithm): Case[] {
  const record = `composite:${algorithm.name}`;
  return vectorFile("composite-rfc10073.txt.gz")
    .filter((line) => line.words[1] === `composite-der:${algorithm.name}`)
    .flatMap((line) => {
      const signed = signedOf(line.words);
      const [lattice, curvePart] = parts(algorithm, signed);
      const fixed = fixedOf(algorithm.curve, ...rsOfDer(curvePart));
      return [
        known(`${line.source}: its curve part rewritten as r ‖ s, under the record's type`, true, {
          ...signed,
          type: record,
          sig: concat(lattice, fixed),
        }),
        known(`${line.source}: unchanged, under the record's type`, false, {
          ...signed,
          type: record,
        }),
        known(`${line.source}: the second signature (r, n − s)`, true, mirrored(algorithm, signed)),
      ];
    });
}

/** The cases that matter for a type made of parts. */
function knownCases(algorithm: Algorithm, rng: Rng): Case[] {
  const { mlDsa, curve } = algorithm;
  const keys = rng.pick(pool(algorithm));
  const label = ascii(algorithm.label);
  const M = someMessage(rng);
  const ctx = ascii("sv2/two/ballot");
  const record = signedBy(algorithm, keys, false, M, ctx);
  const ietf = signedBy(algorithm, keys, true, M, ctx);
  const Mr = representative(algorithm, M, ctx);
  const other = representative(algorithm, concat(M, new Uint8Array(1)), ctx);
  const [lattice, curvePart] = parts(algorithm, record);
  const [, curveDer] = parts(algorithm, ietf);
  const longest = signedBy(algorithm, keys, false, M, rng.bytes(255));
  const ecdsaType = `ecdsa:${curve.name}:${curve.hash}`;
  const plain = { pk: keys.mlDsa.pk, sig: lattice, type: mlDsa.name };
  const plainCurve = { pk: keys.ecdsa.pk, sig: curvePart, type: ecdsaType, ctx: empty };
  return [
    known("the record's form", true, record),
    known("the form of RFC 10073", true, ietf),
    known("lattice part valid, curve part of another message", false, {
      ...record,
      sig: concat(lattice, ecdsaSign(keys.ecdsa, curve.hash, other, false)),
    }),
    known("curve part valid, lattice part of another message", false, {
      ...record,
      sig: concat(mlDsaSign(keys.mlDsa, other, label), curvePart),
    }),
    known("RFC 10073: lattice part valid, curve part of another message", false, {
      ...ietf,
      sig: concat(lattice, ecdsaSign(keys.ecdsa, curve.hash, other, true)),
    }),
    known("RFC 10073: curve part valid, lattice part of another message", false, {
      ...ietf,
      sig: concat(mlDsaSign(keys.mlDsa, other, label), curveDer),
    }),
    known(
      "lattice part: the message itself signed by the same key, as a standalone key signs",
      false,
      {
        ...record,
        sig: concat(mlDsaSign(keys.mlDsa, M, ctx), curvePart),
      },
    ),
    known(
      "curve part: the message itself signed by the same key, as a standalone key signs",
      false,
      {
        ...record,
        sig: concat(lattice, ecdsaSign(keys.ecdsa, curve.hash, M, false)),
      },
    ),
    known("lattice part: the representative signed without the label", false, {
      ...record,
      sig: concat(mlDsaSign(keys.mlDsa, Mr, empty), curvePart),
    }),
    known("the lattice part as a standalone ML-DSA signature of the message", false, {
      ...plain,
      M,
      ctx,
    }),
    known(
      "the lattice part as a standalone ML-DSA signature of the representative under the label",
      true,
      { ...plain, M: Mr, ctx: label },
    ),
    known("the curve part as a standalone ECDSA signature of the message", false, {
      ...plainCurve,
      M,
    }),
    known("the curve part as a standalone ECDSA signature of the representative", true, {
      ...plainCurve,
      M: Mr,
    }),
    known("the composite key as an ML-DSA key", false, {
      ...plain,
      pk: record.pk,
      M: Mr,
      ctx: label,
    }),
    known("the ML-DSA key alone as the composite key", false, { ...record, pk: keys.mlDsa.pk }),
    known("the bytes of RFC 10073 under the record's type", false, { ...ietf, type: record.type }),
    known("the record's bytes under the type of RFC 10073", false, { ...record, type: ietf.type }),
    known("a second signature: (r, n − s) in the curve part", true, mirrored(algorithm, record)),
    known(
      "RFC 10073: a second signature: (r, n − s) in the curve part",
      true,
      mirrored(algorithm, ietf),
    ),
    known("RFC 10073: the curve part with a zero byte before r", false, {
      ...ietf,
      sig: concat(lattice, derOf(...rsOfDer(curveDer), "a zero byte before r")),
    }),
    known("the parts in the other order", false, { ...record, sig: concat(curvePart, lattice) }),
    known("the keys in the other order", false, {
      ...record,
      pk: concat(keys.ecdsa.pk, keys.mlDsa.pk),
    }),
    known("another context", false, { ...record, ctx: ascii("sv2/two/other") }),
    known("no context where one was signed", false, { ...record, ctx: empty }),
    known("a context of 255 bytes", true, longest),
    known("a context of 256 bytes", false, {
      ...longest,
      ctx: concat(longest.ctx, new Uint8Array(1)),
    }),
    ...fromVectors(algorithm),
  ];
}

/** The same for the type of three parts. */
function knownThree(algorithm: Algorithm, third: SlhDsaSet, rng: Rng): Case[] {
  const keys = keyPair(algorithm, third);
  const slhDsa = need(keys.slhDsa);
  const label = ascii(algorithm.label);
  const M = someMessage(rng);
  const ctx = ascii("sv2/three/manifest");
  const second = ascii("three");
  const three = signedByThree(algorithm, third, keys, M, ctx, second);
  const Mr = representative(algorithm, M, ctx);
  const other = representative(algorithm, concat(M, new Uint8Array(1)), ctx);
  const [lattice, curvePart, last] = parts(algorithm, three);
  const two = { type: `composite:${algorithm.name}`, M, ctx };
  return [
    known("three parts", true, three),
    known("lattice part of another message, the other two valid", false, {
      ...three,
      sig: concat(mlDsaSign(keys.mlDsa, other, label), curvePart, last),
    }),
    known("curve part of another message, the other two valid", false, {
      ...three,
      sig: concat(lattice, ecdsaSign(keys.ecdsa, algorithm.curve.hash, other, false), last),
    }),
    known("hash-based part of another message, the other two valid", false, {
      ...three,
      sig: concat(lattice, curvePart, slhDsaSign(slhDsa, other, second)),
    }),
    known("hash-based part: the message itself signed, as a standalone key signs", false, {
      ...three,
      sig: concat(lattice, curvePart, slhDsaSign(slhDsa, M, second)),
    }),
    known("the hash-based part under another context", false, { ...three, second: ascii("two") }),
    known("the hash-based part under no context", false, { ...three, second: empty }),
    known("the hash-based part left out", false, { ...three, sig: concat(lattice, curvePart) }),
    known("a second signature: (r, n − s) in the curve part", true, mirrored(algorithm, three)),
    known("signature and key of three parts under the type of two", false, {
      ...two,
      pk: three.pk,
      sig: three.sig,
    }),
    known("signature and key of two parts under the type of three", false, {
      ...three,
      pk: concat(keys.mlDsa.pk, keys.ecdsa.pk),
      sig: concat(lattice, curvePart),
    }),
    known("the first two parts as a signature of the type of two", true, {
      ...two,
      pk: concat(keys.mlDsa.pk, keys.ecdsa.pk),
      sig: concat(lattice, curvePart),
    }),
    known(
      "the hash-based part as a standalone SLH-DSA signature of the representative under its context",
      true,
      { type: third.name, pk: slhDsa.pk, M: Mr, sig: last, ctx: second },
    ),
    known("the hash-based part as a standalone SLH-DSA signature of the message", false, {
      type: third.name,
      pk: slhDsa.pk,
      M,
      sig: last,
      ctx: second,
    }),
  ];
}

function base(algorithm: Algorithm, rng: Rng, der: boolean = rng.chance(1, 2)): Signed {
  return signedBy(algorithm, rng.pick(pool(algorithm)), der, someMessage(rng), someContext(rng));
}

/** The signed messages of three parts that a campaign edits, as few as for SLH-DSA alone. */
const threeBases: Signed[] = [];
const threeKeys = memo((algorithm: Algorithm) => [
  keyPair(algorithm, recordThird),
  keyPair(algorithm, recordThird),
]);
function baseThree(rng: Rng, total: number): Signed {
  while (threeBases.length < basesFor(total)) {
    const keys = rng.pick(threeKeys(recordAlgorithm));
    threeBases.push(
      signedByThree(
        recordAlgorithm,
        recordThird,
        keys,
        someMessage(rng),
        someContext(rng),
        someContext(rng),
      ),
    );
  }
  return rng.pick(threeBases);
}

export const composite: Suite = {
  files: ["composite-rfc10073.txt.gz"],
  targets: [
    ...algorithms.map((algorithm) =>
      signatureTarget({
        name: algorithm.name,
        unavailable: () => mlDsaLacking(algorithm.mlDsa).reason,
        claims: (type) =>
          type === `composite:${algorithm.name}` || type === `composite-der:${algorithm.name}`,
        base: (rng) => base(algorithm, rng),
        edits: edits(algorithm),
        oracle,
        known: (rng) => knownCases(algorithm, rng),
        sample: (rng) => base(algorithm, rng, false),
      }),
    ),
    signatureTarget({
      name: `${recordAlgorithm.name}+${recordThird.name}`,
      unavailable: () =>
        mlDsaLacking(recordAlgorithm.mlDsa).reason ?? slhDsaLacking(recordThird).reason,
      claims: (type) => type === `composite-slh:${recordAlgorithm.name}:${recordThird.name}`,
      base: baseThree,
      edits: threeEdits(recordAlgorithm, recordThird),
      oracle,
      known: (rng) => knownThree(recordAlgorithm, recordThird, rng),
      remarks: () => [`${threeBases.length} signatures of Node were edited`],
    }),
  ],
};
