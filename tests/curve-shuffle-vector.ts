// Public two-row P-384 TW diagnostic. Generate without --measure to freeze the bytes first.
// The §1.4 hash-to-curve domain tag is a proposal for this trial.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  commitmentsOf,
  pedersenOver,
  shuffleWith,
  type Commitments,
  type Row,
  type ShuffleProof,
} from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import { p384ShuffleGroup as group, encodePoint, type Point } from "./p384-shuffle-group.ts";
import type { Value } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { measure: { type: "boolean", default: false } },
});
assert.equal(positionals.length, 1, "node tests/curve-shuffle-vector.ts [--measure] DIR");
const dir = item(positionals, 0);
const phases: Record<string, number> = {};
let start = values.measure ? performance.now() : 0;
function complete(phase: string) {
  if (values.measure) {
    const now = performance.now();
    phases[phase] = Math.round(now - start);
    start = now;
  }
}

const code = Buffer.alloc(32, 1);
const root = Buffer.alloc(32, 2);
const unit = Buffer.alloc(32, 3);
const input = Buffer.alloc(32, 4);
const context = [code, root, unit, 0n, 1n];
const key = group.exp(group.g, 19n);
function encrypt(nonce: bigint, mark: bigint): Row<Point> {
  return [[group.exp(group.g, nonce), group.mul(group.exp(key, nonce), group.exp(group.g, mark))]];
}
const before = [encrypt(5n, 0n), encrypt(7n, 1n)];
const matrix = (rows: readonly Row<Point>[]) =>
  rows.map((row) => row.map(([a, b]) => [encodePoint(a), encodePoint(b)]));
complete("setup");

function digest(label: string, fields: readonly Value[]) {
  return createHash("sha512")
    .update("sv2/" + label + "\0")
    .update(cbor(fields))
    .digest();
}
const bases: Point[] = [];
for (const index of [0n, 1n, 2n]) {
  const base = await group.hash(digest("mix-generator", [...context, index]).subarray(0, 32));
  assert(group.member(base) && ![group.one, group.g, ...bases].some((p) => group.equal(base, p)));
  bases.push(base);
}
const commitment = await pedersenOver(group, code, bases);
complete("generators");

const order = [1, 0] as const;
const nonces = [13n, 17n] as const;
const after = shuffleWith(group, key, before, {
  permutation: order,
  randomness: nonces.map((r) => [r]),
});
// Use the public test key to check that distinct plaintexts really switched places.
for (const [i, j] of order.entries()) {
  const [a, b] = item(item(after, i), 0);
  assert(!group.equal(a, item(item(before, j), 0)[0]));
  assert(group.equal(b, group.mul(group.exp(a, 19n), group.exp(group.g, BigInt(j)))));
}
complete("mix");

const statement = [
  ...context,
  input,
  "tw-rows",
  encodePoint(key),
  bases.map(encodePoint),
  matrix(before),
  matrix(after),
];
const reduce = (n: bigint) => ((n % group.q) + group.q) % group.q;
const h2s = (label: string, ...fields: Value[]) => fromBigEndian(digest(label, fields)) % group.q;
const blind = (r: bigint) => group.exp(group.g, r);
const withBlinding = (r: bigint, base: Point, exponent: bigint) =>
  group.mul(blind(r), group.exp(base, exponent));

// These distinct public blindings and masks make the fixture reproducible.
const r = [23n, 29n] as const;
const links = [31n, 37n] as const;
const permutation = r.map((rj, j) => group.mul(blind(rj), commitment.base(1 + item(order, j))));
const batch = order.map((_, j) =>
  h2s("mix-batch", statement, permutation.map(encodePoint), BigInt(j)),
);
const permuted = order.map((j) => item(batch, j));
const chain: Point[] = [];
let productBlind = 0n;
for (const [i, factor] of permuted.entries()) {
  productBlind = reduce(item(links, i) + factor * productBlind);
  chain.push(
    withBlinding(item(links, i), i === 0 ? commitment.base(0) : item(chain, i - 1), factor),
  );
}

const masks = {
  sum: 41n,
  product: 43n,
  weighted: 47n,
  column: 53n,
  links: [59n, 61n],
  permuted: [67n, 71n],
};
const weighted = (points: Point[]) =>
  points.reduce((acc, p, i) => group.mul(acc, group.exp(p, item(masks.permuted, i))), group.one);
const commitments: Commitments<Point, Point> = {
  t1: blind(masks.sum),
  t2: blind(masks.product),
  t3: group.mul(blind(masks.weighted), weighted(bases.slice(1))),
  t4: [
    [
      group.mul(blind(masks.column), weighted(after.map((row) => item(row, 0)[0]))),
      group.mul(group.exp(key, masks.column), weighted(after.map((row) => item(row, 0)[1]))),
    ],
  ],
  links: masks.links.map((w, i) =>
    withBlinding(w, i === 0 ? commitment.base(0) : item(chain, i - 1), item(masks.permuted, i)),
  ),
};
function challengeFor(t: Commitments<Point, Point>) {
  return h2s("mix", statement, permutation.map(encodePoint), chain.map(encodePoint), [
    encodePoint(t.t1),
    encodePoint(t.t2),
    encodePoint(t.t3),
    t.t4.map(([a, b]) => [encodePoint(a), encodePoint(b)]),
    t.links.map(encodePoint),
  ]);
}
const challenge = challengeFor(commitments);
const answer = (w: bigint, secret: bigint) => reduce(w - challenge * secret);
const dot = (a: readonly bigint[], b: readonly bigint[]) =>
  a.reduce((sum, x, i) => sum + x * item(b, i), 0n);
const proof: ShuffleProof<Point> = {
  permutation,
  chain,
  challenge,
  sum: answer(masks.sum, r[0] + r[1]),
  product: answer(masks.product, productBlind),
  weighted: answer(masks.weighted, dot(r, batch)),
  columns: [answer(masks.column, -dot(nonces, permuted))],
  links: masks.links.map((w, i) => answer(w, item(links, i))),
  permuted: masks.permuted.map((w, i) => answer(w, item(permuted, i))),
};
const scalar = (n: bigint) => bigEndian(n, 48);
function encodeProof(p: ShuffleProof<Point>) {
  return cbor([
    p.permutation.map(encodePoint),
    p.chain.map(encodePoint),
    scalar(p.challenge),
    scalar(p.sum),
    scalar(p.product),
    scalar(p.weighted),
    p.columns.map(scalar),
    p.links.map(scalar),
    p.permuted.map(scalar),
  ]);
}
const proofBytes = encodeProof(proof);
assert.equal(proofBytes.length, 660);
complete("prove");

const mix = { group, key, context: code, commitment };
const rebuild = (p: ShuffleProof<Point>) =>
  challengeFor(commitmentsOf(mix, before, after, p, batch));
assert.equal(rebuild(proof), challenge);
complete("oracle-check");
const changed = {
  ...proof,
  permuted: [item(proof.permuted, 0), reduce(item(proof.permuted, 1) + 1n)],
};
assert.notEqual(rebuild(changed), challenge);
const changedBytes = encodeProof(changed);
assert.equal(changedBytes.length, proofBytes.length);
complete("changed-check");

mkdirSync(dir, { recursive: true });
const hashes: Record<string, string> = {};
const files = {
  "code.bin": code,
  "root.bin": root,
  "unit.bin": unit,
  "input.bin": input,
  "key.bin": encodePoint(key),
  "before.cbor": cbor(matrix(before)),
  "after.cbor": cbor(matrix(after)),
  "bases.cbor": cbor(bases.map(encodePoint)),
  "proof.cbor": proofBytes,
  "proof-root.bin": treeHash([proofBytes]),
  "changed.cbor": changedBytes,
  "changed-root.bin": treeHash([changedBytes]),
};
for (const [name, bytes] of Object.entries(files)) {
  writeFileSync(join(dir, name), bytes);
  hashes[name] = sha(bytes).toString("hex");
}
const summary = { rows: 2, width: 1, proofBytes: proofBytes.length };
writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...summary, hashes }, null, 2) + "\n");
complete("write");
console.log(
  JSON.stringify(
    values.measure
      ? { ...summary, phases, node: process.version, peakKiB: process.resourceUsage().maxRSS }
      : summary,
  ),
);
