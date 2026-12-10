// ML-DSA (FIPS 204) of SafeVote/Sig against the published cases and Node, which has it from
// OpenSSL. Node is asked through a key in the DER form, so a key of another length than the
// parameter set's is refused here: the published cases say what a verifier does with it.
import { generateKeyPairSync, sign } from "node:crypto";
import type { Rng } from "../fuzz/prng.ts";
import {
  ascii,
  common,
  concat,
  contextEdits,
  flipped,
  known,
  lacking,
  memo,
  nodeKey,
  nodeVerify,
  signatureTarget,
  someContext,
  someMessage,
  split,
  withByte,
  type Edit,
  type Pair,
  type Signed,
  type Suite,
} from "./harness.ts";

/** A parameter set: the lengths of FIPS 204, Table 2, and where the parts of a signature lie
    (the challenge is λ/4 bytes at the start, the hint ω + k bytes at the end). */
export interface MlDsaSet {
  name: "ml-dsa-44" | "ml-dsa-65" | "ml-dsa-87";
  pk: number;
  sig: number;
  challenge: number;
  hint: number;
}
export const mlDsaSets: readonly MlDsaSet[] = [
  { name: "ml-dsa-44", pk: 1312, sig: 2420, challenge: 32, hint: 84 },
  { name: "ml-dsa-65", pk: 1952, sig: 3309, challenge: 48, hint: 61 },
  { name: "ml-dsa-87", pk: 2592, sig: 4627, challenge: 64, hint: 83 },
];
const empty = new Uint8Array(0);

export const mlDsaPair = (set: MlDsaSet): Pair => split(generateKeyPairSync(set.name), set.pk);
export const mlDsaSign = (pair: Pair, M: Uint8Array, ctx: Uint8Array): Uint8Array =>
  sign(null, M, { key: pair.privateKey, context: ctx });
/** A key that signs nothing but the edits that need another key. */
const spare = memo(mlDsaPair);
const pool = memo((set: MlDsaSet) => Array.from({ length: 4 }, () => mlDsaPair(set)));

export function mlDsaVerify(
  set: MlDsaSet,
  pk: Uint8Array,
  M: Uint8Array,
  sig: Uint8Array,
  ctx: Uint8Array,
): boolean {
  if (pk.length !== set.pk) return false;
  const key = nodeKey(spare(set).spki, pk);
  return key !== undefined && nodeVerify(null, key, M, sig, { context: ctx });
}

/** Whether this Node signs and verifies ML-DSA and tells two contexts apart. */
export const mlDsaLacking: (set: MlDsaSet) => { reason: string | undefined } = memo((set) => ({
  reason: lacking(`${set.name} with a context`, () => {
    const pair = spare(set);
    const sig = mlDsaSign(pair, ascii("probe"), ascii("a"));
    return (
      mlDsaVerify(set, pair.pk, ascii("probe"), sig, ascii("a")) &&
      !mlDsaVerify(set, pair.pk, ascii("probe"), sig, ascii("b"))
    );
  }),
}));

function base(set: MlDsaSet, rng: Rng, ctx: Uint8Array = someContext(rng)): Signed {
  const pair = rng.pick(pool(set));
  const M = someMessage(rng);
  return { type: set.name, pk: pair.pk, M, sig: mlDsaSign(pair, M, ctx), ctx };
}

const others = (set: MlDsaSet): MlDsaSet[] => mlDsaSets.filter((other) => other !== set);

const edits = (set: MlDsaSet): Edit[] => [
  ...common,
  ...contextEdits,
  {
    name: "challenge bit",
    weight: 2,
    apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, 0, set.challenge) }),
  },
  {
    // A response whose bytes are all ones or all zeros decodes to a coefficient at the edge
    // of what the encoding holds, outside the range that verification allows.
    name: "response byte",
    weight: 3,
    apply: (rng, s) => ({
      ...s,
      sig: withByte(
        s.sig,
        rng.between(set.challenge, set.sig - set.hint - 1),
        rng.pick([0x00, 0xff]),
      ),
    }),
  },
  {
    name: "hint byte",
    weight: 4,
    apply: (rng, s) => ({
      ...s,
      sig: withByte(s.sig, rng.between(set.sig - set.hint, set.sig - 1), rng.below(256)),
    }),
  },
  { name: "other key", weight: 2, apply: (_rng, s) => ({ ...s, pk: spare(set).pk }) },
  {
    name: "other parameter set",
    weight: 1,
    apply: (rng, s) => ({ ...s, type: rng.pick(others(set)).name }),
  },
];

function oracle(signed: Signed): boolean {
  const set = mlDsaSets.find((candidate) => candidate.name === signed.type);
  return set !== undefined && mlDsaVerify(set, signed.pk, signed.M, signed.sig, signed.ctx);
}

export const mlDsa: Suite = {
  files: ["mldsa-acvp.txt.gz", "mldsa-wycheproof.txt.gz"],
  targets: mlDsaSets.map((set) =>
    signatureTarget({
      name: set.name,
      unavailable: () => mlDsaLacking(set).reason,
      claims: (type) => type === set.name,
      base: (rng) => base(set, rng),
      edits: edits(set),
      oracle,
      known: (rng) => {
        const longest = base(set, rng, rng.bytes(255));
        const plain = base(set, rng, empty);
        return [
          known("a context of 255 bytes", true, longest),
          known("a context of 256 bytes", false, {
            ...longest,
            ctx: concat(longest.ctx, empty, new Uint8Array(1)),
          }),
          known("the context left out", false, { ...longest, ctx: empty }),
          known("no context", true, plain),
          known("a context where none was signed", false, { ...plain, ctx: ascii("sv2") }),
          known("another parameter set", false, { ...plain, type: others(set)[0]?.name ?? "" }),
          known("no signature", false, { ...plain, sig: empty }),
          known("no key", false, { ...plain, pk: empty }),
        ];
      },
    }),
  ),
};
