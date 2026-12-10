// SLH-DSA with SHA-2 and small signatures (FIPS 205) of SafeVote/Sig against the published
// cases and Node, which has it from OpenSSL. Node takes a second or so to sign, so a campaign
// edits a small number of signatures many times each; verification, which is what is tested,
// runs in full on every case.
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
  type Edit,
  type Pair,
  type Signed,
  type Suite,
} from "./harness.ts";

/** A parameter set: n and the signature length of FIPS 205, Table 2, and the length of the
    FORS signature, k·(1 + a)·n bytes, which lies between the randomizer and the hypertree
    signature. A public key is 2·n bytes, the seed and the root. */
export interface SlhDsaSet {
  name: "slh-dsa-sha2-128s" | "slh-dsa-sha2-192s" | "slh-dsa-sha2-256s";
  n: number;
  sig: number;
  fors: number;
}
export const slhDsaSets: readonly SlhDsaSet[] = [
  { name: "slh-dsa-sha2-128s", n: 16, sig: 7856, fors: 14 * 13 * 16 },
  { name: "slh-dsa-sha2-192s", n: 24, sig: 16224, fors: 17 * 15 * 24 },
  { name: "slh-dsa-sha2-256s", n: 32, sig: 29792, fors: 22 * 15 * 32 },
];
const empty = new Uint8Array(0);

export const slhDsaPair = (set: SlhDsaSet): Pair => split(generateKeyPairSync(set.name), 2 * set.n);
export const slhDsaSign = (pair: Pair, M: Uint8Array, ctx: Uint8Array): Uint8Array =>
  sign(null, M, { key: pair.privateKey, context: ctx });
const spare = memo(slhDsaPair);
const pool = memo((set: SlhDsaSet) => [slhDsaPair(set), slhDsaPair(set)]);
/** The signed messages that a campaign edits. */
const made = new Map<SlhDsaSet, Signed[]>();
function bases(set: SlhDsaSet): Signed[] {
  const before = made.get(set);
  if (before !== undefined) return before;
  const list: Signed[] = [];
  made.set(set, list);
  return list;
}

export function slhDsaVerify(
  set: SlhDsaSet,
  pk: Uint8Array,
  M: Uint8Array,
  sig: Uint8Array,
  ctx: Uint8Array,
): boolean {
  if (pk.length !== 2 * set.n) return false;
  const key = nodeKey(spare(set).spki, pk);
  return key !== undefined && nodeVerify(null, key, M, sig, { context: ctx });
}

/** Whether this Node signs and verifies SLH-DSA and tells two contexts apart. */
export const slhDsaLacking: (set: SlhDsaSet) => { reason: string | undefined } = memo((set) => ({
  reason: lacking(`${set.name} with a context`, () => {
    const pair = spare(set);
    const sig = slhDsaSign(pair, ascii("probe"), ascii("a"));
    return (
      slhDsaVerify(set, pair.pk, ascii("probe"), sig, ascii("a")) &&
      !slhDsaVerify(set, pair.pk, ascii("probe"), sig, ascii("b"))
    );
  }),
}));

function fresh(set: SlhDsaSet, rng: Rng, ctx: Uint8Array = someContext(rng)): Signed {
  const pair = rng.pick(pool(set));
  const M = someMessage(rng);
  return { type: set.name, pk: pair.pk, M, sig: slhDsaSign(pair, M, ctx), ctx };
}

/** How many signatures a campaign of `total` cases edits: one for every 2,500 cases, at
    least 2 and at most 40. */
export const basesFor = (total: number): number =>
  Math.min(40, Math.max(2, Math.ceil(total / 2500)));

function base(set: SlhDsaSet, rng: Rng, total: number): Signed {
  const list = bases(set);
  while (list.length < basesFor(total)) list.push(fresh(set, rng));
  return rng.pick(list);
}

const others = (set: SlhDsaSet): SlhDsaSet[] => slhDsaSets.filter((other) => other !== set);

const edits = (set: SlhDsaSet): Edit[] => [
  ...common,
  ...contextEdits,
  {
    name: "randomizer bit",
    weight: 2,
    apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, 0, set.n) }),
  },
  {
    name: "FORS signature bit",
    weight: 3,
    apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, set.n, set.n + set.fors) }),
  },
  {
    name: "hypertree signature bit",
    weight: 3,
    apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig, set.n + set.fors, set.sig) }),
  },
  { name: "seed bit", weight: 1, apply: (rng, s) => ({ ...s, pk: flipped(rng, s.pk, 0, set.n) }) },
  {
    name: "root bit",
    weight: 1,
    apply: (rng, s) => ({ ...s, pk: flipped(rng, s.pk, set.n, 2 * set.n) }),
  },
  { name: "other key", weight: 2, apply: (_rng, s) => ({ ...s, pk: spare(set).pk }) },
  {
    name: "other parameter set",
    weight: 1,
    apply: (rng, s) => ({ ...s, type: rng.pick(others(set)).name }),
  },
];

function oracle(signed: Signed): boolean {
  const set = slhDsaSets.find((candidate) => candidate.name === signed.type);
  return set !== undefined && slhDsaVerify(set, signed.pk, signed.M, signed.sig, signed.ctx);
}

export const slhDsa: Suite = {
  files: ["slhdsa-acvp.txt.gz"],
  targets: slhDsaSets.map((set) =>
    signatureTarget({
      name: set.name,
      unavailable: () => slhDsaLacking(set).reason,
      claims: (type) => type === set.name,
      base: (rng, total) => base(set, rng, total),
      edits: edits(set),
      oracle,
      known: (rng) => {
        const longest = fresh(set, rng, rng.bytes(255));
        const plain = fresh(set, rng, empty);
        return [
          known("a context of 255 bytes", true, longest),
          known("a context of 256 bytes", false, {
            ...longest,
            ctx: concat(longest.ctx, new Uint8Array(1)),
          }),
          known("the context left out", false, { ...longest, ctx: empty }),
          known("no context", true, plain),
          known("a context where none was signed", false, { ...plain, ctx: ascii("sv2") }),
          known("another parameter set", false, { ...plain, type: others(set)[0]?.name ?? "" }),
          known("no signature", false, { ...plain, sig: empty }),
          known("no key", false, { ...plain, pk: empty }),
        ];
      },
      remarks: () => [`${bases(set).length} signatures of Node were edited`],
    }),
  ),
};
