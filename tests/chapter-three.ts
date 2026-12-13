// Chapter 3 known answers for the integer-suite transcript and structural identifiers. Every line has an ID, exact
// preimage, SHA-256 and a 32-byte reduced scalar (or "-" for structural H).
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { commitmentsOf, pedersenOver, type ShuffleProof } from "../engine/shuffle.ts";
import { integers } from "../engine/shuffle/integers.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { G, P, Q, pow } from "./reference/group.ts";
import { encodeRows, shuffleInputs, shuffleVector } from "./shuffle-transcript-vector.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const wire = { depth: 16, size: 1 << 20 };
const digestLines: string[] = [];
const sample = (offset: number) =>
  Buffer.from(Array.from({ length: 32 }, (_, i) => (offset + i) % 256));
const point = (x: bigint) => bigEndian(x, 512);
const element = (exponent: number) => point(pow(G, BigInt(exponent)));
const reduced = (bytes: Buffer) => fromBigEndian(bytes) % Q;
const flipped = (original: Buffer) => {
  const bytes = Buffer.from(original);
  bytes[0] = bytes.readUInt8(0) ^ 1;
  return bytes;
};

function vector(id: string, label: string, values: readonly Value[], scalar: boolean) {
  const cbor = encode(wire, values);
  assert(cbor.ok);
  const preimage = Buffer.concat([Buffer.from("sv2/" + label + "\0", "ascii"), cbor.bytes]);
  const digest = hash("sha256", preimage, "buffer");
  digestLines.push(id + " " + digest.toString("hex"));
  const challenge = scalar ? Buffer.from(bigEndian(reduced(digest), 32)).toString("hex") : "-";
  console.log([id, preimage.toString("hex"), digest.toString("hex"), challenge].join(" "));
  return digest;
}

function pair(
  id: string,
  label: string,
  good: readonly Value[],
  changed: readonly Value[],
  scalar = true,
) {
  const digest = vector(id, label, good, scalar);
  const other = vector(id + "-flipped", label, changed, scalar);
  assert(!digest.equals(other));
  if (scalar) assert.notEqual(reduced(digest), reduced(other));
  return digest;
}

const suite = [
  "sv2-int4096-sha256",
  ["int", point(P), bigEndian(Q, 32), point(G)],
  256n,
  512n,
  32n,
  "sha256",
  "reduce",
  "int-cofactor",
];
const hs = pair("suite", "suite", [suite], [suite.with(2, 257n)], false);
const definition = sample(0),
  roll = sample(32),
  ceremony = sample(64);
const hd = pair("definition", "definition", [hs, definition], [hs, flipped(definition)], false);
const hr = pair("roll", "roll", [hd, roll], [hd, flipped(roll)], false);
const keys = [hr, ceremony, element(7), [10, 13, 16].map(element)];
const hk = pair("keys", "keys", keys, keys.with(1, flipped(ceremony)), false);
const a = sample(96),
  b = sample(128);
const first = pair("state-1", "state", [hk, a], [hk, flipped(a)], false);
const second = pair("state-2", "state", [first, b], [first, flipped(b)], false);
const ballot = [second, ["public", sample(160)], sample(192), 1n, "west"];
const hb = pair("ballot", "ballot", ballot, ballot.with(3, 2n), false);
// Independently published §3.2 fixture for the same starting record.
assert.equal(
  hk.toString("hex"),
  "9f059d6a523ed1330fe1b35dec5c48a77948e41668a73bcfe0726a9ad971b2bc",
);
assert.equal(
  second.toString("hex"),
  "7d0e5981b0d1e2223c44be38681ca2b9071c430985b63009d597cf5584b4dd29",
);

const cipher = [element(2), element(3)],
  branches = [
    [element(4), element(5)],
    [element(6), element(7)],
  ];
const selection = [hb, "mayor", 0n, 1n, cipher, branches];
pair("selection", "selection", selection, selection.with(2, 1n));
const limit = [hb, "mayor", 1n, cipher, branches];
pair("limit", "limit", limit, limit.with(2, 2n));
const uv = [element(5), element(10)];
const sumPosition = ["sum", "mayor", 0n, 1n];
const share: Value[] = [hk, definition, sumPosition, 1n, element(10), cipher, element(4), uv];
pair("share-sum", "share", share, share.with(2, sumPosition.with(3, 0n)));
const openPosition = ["open", roll, 0n, 1n];
pair("share-open", "share", share.with(2, openPosition), share.with(2, openPosition.with(2, 1n)));
const ready = [hk, 1n, element(10), element(2), element(4), uv];
pair("ready", "ready", ready, ready.with(1, 2n));
const guardian = [
  hd,
  1n,
  [element(7), element(3)],
  Buffer.alloc(1665, 0x42),
  [element(4), element(5)],
];
pair("guardian", "guardian", guardian, guardian.with(1, 2n));

// Reuse the independently generated, accepted shuffle. The proof stores
// responses. Reconstruct T from those and the complete public statement.
const context = {
  code: Buffer.alloc(32, 1),
  canvassRoot: Buffer.alloc(32, 2),
  unit: Buffer.alloc(32, 3),
  stage: 0n,
  mixer: 1n,
  input: Buffer.alloc(32, 4),
};
const key = pow(G, 19n),
  prior = shuffleInputs(key);
const mix = await shuffleVector(context, key, prior, []);
const group = { ...integers, challengeBits: 256 };
const decoded = decode(wire, mix.proofBytes);
const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
assert(decoded.ok && isArray(decoded.value) && decoded.value.length === 9);
const fields = decoded.value;
function number(v: Value) {
  assert(v instanceof Uint8Array);
  return fromBigEndian(v);
}
function numbers(i: number) {
  const v = item(fields, i);
  assert(isArray(v));
  return v.map(number);
}
const proof: ShuffleProof<bigint> = {
  permutation: numbers(0),
  chain: numbers(1),
  challenge: number(item(fields, 2)),
  sum: number(item(fields, 3)),
  product: number(item(fields, 4)),
  weighted: number(item(fields, 5)),
  columns: numbers(6),
  links: numbers(7),
  permuted: numbers(8),
};
const commitment = await pedersenOver(group, context.code, mix.bases);
const t = commitmentsOf(
  { group, key, context: context.code, commitment },
  prior,
  mix.outputs,
  proof,
  mix.batch,
);
const statement = [
  context.code,
  context.canvassRoot,
  context.unit,
  context.stage,
  context.mixer,
  context.input,
  "tw-rows",
  point(key),
  mix.bases.map(point),
  encodeRows(prior),
  encodeRows(mix.outputs),
];
const perm = item(fields, 0),
  chain = item(fields, 1);
const commit = [
  point(t.t1),
  point(t.t2),
  point(t.t3),
  t.t4.map((col) => col.map(point)),
  t.links.map(point),
];
const batch = pair("mix-batch", "mix-batch", [statement, perm, 0n], [statement, perm, 1n]);
const challenge = pair(
  "mix",
  "mix",
  [statement, perm, chain, commit],
  [statement, perm, chain, commit.with(0, point((t.t1 * G) % P))],
);
assert.equal(reduced(batch), item(mix.batch, 0));
assert.equal(reduced(challenge), mix.challenge);
// §3.4/§3.6. All handles, salts and identifiers here are fixed public test bytes.
const code = sample(0),
  unit = sample(32),
  one = sample(64),
  two = sample(96);
const header = [["public", sample(160)], sample(192), 2n, 1n, "west", [["mayor", one]]];
pair(
  "tracker",
  "id",
  [code, "ballot-header", 1n, header],
  [code, "ballot-header", 1n, header.with(3, 2n)],
  false,
);
pair("reg-commit", "reg-commit", [code, "registry-007"], [code, "registry-7"], false);
const evidence = ["in-person", "registrar", unit, 256n];
pair("evidence-commit", "evidence-commit", [code, evidence], [code, evidence.with(3, 257n)], false);
pair(
  "mix-unit",
  "mix-unit",
  [code, "town", ["mayor", "judge"], 0n],
  [code, "town", ["mayor", "judge"], 1n],
  false,
);
pair("mix-input", "mix-input", [code, unit, [one, two]], [code, unit, [two, one]], false);
const row = [
  [element(1), element(2)],
  [element(3), element(4)],
];
pair("audit-id", "audit-id", [code, unit, row], [code, unit, row.toReversed()], false);
pair("ready-base", "ready-base", [code], [flipped(code)], false);
const commits = [one, two],
  shares = [unit, sample(112)],
  finals = [b, sample(160)];
pair(
  "guardian-record",
  "guardian-record",
  [hd, commits, shares],
  [hd, commits, shares.toReversed()],
  false,
);
pair(
  "ceremony",
  "ceremony",
  [hd, commits, shares, finals],
  [hd, commits, shares, finals.toReversed()],
  false,
);
assert.equal(
  digestLines.join("\n") + "\n",
  readFileSync(new URL("./fixtures/chapter-three-digests.txt", import.meta.url), "utf8"),
);
