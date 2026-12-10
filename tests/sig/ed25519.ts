// Ed25519 (RFC 8032) of SafeVote/Sig against the published cases and Node.
//
// The Lean verifier decodes the key and R exactly as Section 5.1.3 says, wants S below L,
// refuses a key or an R of small order and checks [S]B = R + [k]A. Node checks the same
// equation through OpenSSL and may say yes in two cases where the Lean type says no. The
// oracle below states both:
//
//   - OpenSSL also reads a key that is not the one encoding of its point, with a y that is
//     not below p or with the sign bit set where x is 0.
//   - Node 26 refuses a key or an R of small order, as the Web Cryptography API says. A Node
//     that passes the question to OpenSSL unchanged accepts them.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
} from "node:crypto";
import type { Rng } from "../fuzz/prng.ts";
import {
  ascii,
  bigEndian,
  common,
  concat,
  contextGiven,
  fromBigEndian,
  hex,
  known,
  lacking,
  memo,
  nodeKey,
  nodeVerify,
  signatureTarget,
  signedOf,
  someMessage,
  split,
  unhex,
  vectorFile,
  type Edit,
  type Pair,
  type Signed,
  type Suite,
} from "./harness.ts";

const p = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const empty = new Uint8Array(0);
const littleEndian = (bytes: Uint8Array): bigint =>
  fromBigEndian(Uint8Array.from(bytes).toReversed());
const toLittleEndian = (value: bigint): Uint8Array => bigEndian(value, 32).toReversed();
/** The point (0, 1), which is the neutral element, in its one encoding and in three others
    that RFC 8032 does not read: the sign bit set, y + p, and both. */
const identity = unhex(`01${"00".repeat(31)}`);
const identities = [
  identity,
  unhex(`01${"00".repeat(30)}80`),
  unhex(`ee${"ff".repeat(30)}7f`),
  unhex(`ee${"ff".repeat(31)}`),
];
/** Encodings that Section 5.1.3 does not read: a y that is not below p (p, p + 3 and p + 18),
    and x = 0 with the sign bit set (y = p − 1). */
const unreadable = [
  unhex(`ed${"ff".repeat(30)}7f`),
  unhex(`f0${"ff".repeat(30)}7f`),
  unhex(`ff${"ff".repeat(30)}7f`),
  unhex(`ec${"ff".repeat(31)}`),
];

const pair = (): Pair => split(generateKeyPairSync("ed25519"), 32);
/** Four keys that sign and a fifth for the edits that need another key. */
let pairs: Pair[] | undefined;
const pool = (): Pair[] => (pairs ??= Array.from({ length: 5 }, pair));
const spare = (): Pair => pool()[4] ?? pair();
/** How often Node said yes where the Lean type says no for one of the two stated reasons. */
let lax = 0;
/** The encodings of the eight points of small order: the keys of the cases that Wycheproof
    marks as such. */
const small = memo(
  (file: string) =>
    new Set(
      vectorFile(file)
        .filter((line) => line.source.includes("SmallOrderPublicKey"))
        .map((line) => line.words[2] ?? ""),
    ),
);
const smallOrder = (point: Uint8Array): boolean => small("ed25519.txt.gz").has(hex(point));

/** Whether a key is the one encoding that Section 5.1.3 gives its point. */
function canonical(pk: Uint8Array): boolean {
  const y = littleEndian(pk) & ((1n << 255n) - 1n);
  const signBit = (pk[31] ?? 0) >> 7 === 1;
  return y < p && !(signBit && (y === 1n || y === p - 1n));
}

function oracle(signed: Signed): boolean {
  // Ed25519 has no context: the Lean type refuses every context but the empty one.
  if (signed.type !== "ed25519" || signed.ctx.length !== 0 || signed.pk.length !== 32) return false;
  const key = nodeKey(spare().spki, signed.pk);
  if (key === undefined || !nodeVerify(null, key, signed.M, signed.sig, {})) return false;
  const strict =
    canonical(signed.pk) && !smallOrder(signed.pk) && !smallOrder(signed.sig.subarray(0, 32));
  if (!strict) lax++;
  return strict;
}

/** A key pair made from a seed as Section 5.1.5 says: the secret scalar a and A = [a]B. */
function seeded(rng: Rng): { a: bigint; A: Uint8Array } {
  const seed = rng.bytes(32);
  const der = concat(unhex("302e020100300506032b657004220420"), seed);
  const made = createPublicKey(
    createPrivateKey({ key: Buffer.from(der), format: "der", type: "pkcs8" }),
  );
  const h = Uint8Array.from(createHash("sha512").update(seed).digest().subarray(0, 32));
  h[0] = (h[0] ?? 0) & 248;
  h[31] = ((h[31] ?? 0) & 127) | 64;
  return { a: littleEndian(h), A: made.export({ type: "spki", format: "der" }).subarray(-32) };
}

/** A signature that satisfies the equation of RFC 8032 on every message when the neutral
    element is the key. No private key makes it: with R = [a]B, [a mod L]B = R + [k](0, 1)
    holds for every k. */
function forged(rng: Rng): Uint8Array {
  const { a, A } = seeded(rng);
  return concat(A, toLittleEndian(a % L));
}

/** A signed message that satisfies the equation of RFC 8032 with the neutral element as R:
    [k·a mod L]B = (0, 1) + [k]A. Only the holder of the private key makes it. */
function withNeutralR(rng: Rng, M: Uint8Array): Signed {
  const { a, A } = seeded(rng);
  const k =
    littleEndian(
      createHash("sha512")
        .update(concat(identity, A, M))
        .digest(),
    ) % L;
  return {
    type: "ed25519",
    pk: A,
    M,
    sig: concat(identity, toLittleEndian((k * a) % L)),
    ctx: empty,
  };
}

function base(rng: Rng): Signed {
  const keys = rng.pick(pool().slice(0, 4));
  const M = someMessage(rng);
  return { type: "ed25519", pk: keys.pk, M, sig: sign(null, M, keys.privateKey), ctx: empty };
}

const edits: readonly Edit[] = [
  ...common,
  contextGiven,
  {
    // S + jL is the same scalar as S, written with a number that is not below L.
    name: "S plus a multiple of L",
    weight: 3,
    apply: (rng, s) => {
      const S = littleEndian(s.sig.subarray(32)) + BigInt(rng.between(1, 14)) * L;
      return { ...s, sig: concat(s.sig.subarray(0, 32), toLittleEndian(S)) };
    },
  },
  {
    name: "R in an encoding that RFC 8032 does not read",
    weight: 2,
    apply: (rng, s) => ({ ...s, sig: concat(rng.pick(unreadable), s.sig.subarray(32)) }),
  },
  {
    name: "key in an encoding that RFC 8032 does not read",
    weight: 2,
    apply: (rng, s) => ({ ...s, pk: rng.pick(unreadable) }),
  },
  {
    name: "the neutral element as the key",
    weight: 3,
    apply: (rng, s) => ({ ...s, pk: rng.pick(identities), sig: forged(rng) }),
  },
  { name: "the neutral element as R", weight: 2, apply: (rng, s) => withNeutralR(rng, s.M) },
  { name: "other key", weight: 2, apply: (_rng, s) => ({ ...s, pk: spare().pk }) },
];

export const ed25519: Suite = {
  files: ["ed25519.txt.gz"],
  targets: [
    signatureTarget({
      name: "ed25519",
      unavailable: () =>
        lacking("Ed25519", () => {
          const keys = spare();
          const sig = sign(null, ascii("probe"), keys.privateKey);
          const signed = { type: "ed25519", pk: keys.pk, M: ascii("probe"), sig, ctx: empty };
          return oracle(signed) && !oracle({ ...signed, M: ascii("other") });
        }),
      claims: (type) => type === "ed25519",
      base,
      edits,
      oracle,
      known: (rng) => {
        const signed = base(rng);
        const S = littleEndian(signed.sig.subarray(32));
        const R = signed.sig.subarray(0, 32);
        const free = forged(rng);
        return [
          known("a signature", true, signed),
          known("S + L in place of S", false, { ...signed, sig: concat(R, toLittleEndian(S + L)) }),
          known("an R with y = p", false, {
            ...signed,
            sig: concat(unreadable[0] ?? empty, signed.sig.subarray(32)),
          }),
          known("a context", false, { ...signed, ctx: ascii("sv2") }),
          known("the neutral element as the key, the equation of RFC 8032 satisfied", false, {
            ...signed,
            pk: identity,
            sig: free,
          }),
          ...identities
            .slice(1)
            .map((pk, index) =>
              known(
                `the same under another encoding of that key (${["sign bit set", "y + p", "both"][index] ?? ""})`,
                false,
                { ...signed, pk, sig: free },
              ),
            ),
          known(
            "the neutral element as R, the equation of RFC 8032 satisfied",
            false,
            withNeutralR(rng, signed.M),
          ),
          // The cases that Wycheproof leaves to the implementation: a key of small order is
          // refused, a key of mixed order is as good as any other.
          ...vectorFile("ed25519.txt.gz")
            .filter((line) => line.expected === "?")
            .map((line) =>
              known(
                line.source,
                !line.source.includes("SmallOrderPublicKey"),
                signedOf(line.words),
              ),
            ),
        ];
      },
      remarks: () => [
        `${lax} signatures in this run that Node accepts and the Lean type refuses: a key that is not the encoding of its point, or a key or an R of small order`,
      ],
    }),
  ],
};
