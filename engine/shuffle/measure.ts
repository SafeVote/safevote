/* Measures one mixer's work in the integer group: time, proof bytes and group operations.

     node engine/shuffle/measure.ts <rows> <width> [repeats] [generator file]

   It is not part of `make test`. Hashing the key elements into the group is the slow part of a
   first run, so they are kept in the generator file when one is named, one hexadecimal number
   to a line, and read back from it. Several processes can share that work:

     node engine/shuffle/measure.ts <from> <to> generators <file>

   writes the key elements of the places from <from> up to <to>, and the files of consecutive
   ranges, joined in order, are a generator file. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { integers } from "./integers.ts";
import {
  encodeProof,
  generators,
  listMembers,
  pedersenOver,
  proveShuffle,
  shuffle,
  verifyShuffle,
} from "../shuffle.ts";
import type { Group, Mix, Row } from "../shuffle.ts";

interface Counts {
  /** Calls of the group's multiplication. */
  mul: number;
  /** Calls of its exponentiation, and the multiplications square-and-multiply makes of them. */
  exp: number;
  expMul: number;
  /** Calls of its membership test, each an exponentiation by q. */
  member: number;
  /** Elements hashed into the group. */
  hash: number;
}
const none = (): Counts => ({ mul: 0, exp: 0, expMul: 0, member: 0, hash: 0 });
let counts = none();

const ones = (n: bigint): number => n.toString(2).replaceAll("0", "").length;
const steps = (n: bigint): number => (n === 0n ? 0 : n.toString(2).length + ones(n) - 2);
const group: Group<bigint> = {
  ...integers,
  mul(a, b) {
    counts.mul++;
    return integers.mul(a, b);
  },
  exp(a, n) {
    counts.exp++;
    counts.expMul += steps(n);
    return integers.exp(a, n);
  },
  member(a) {
    counts.member++;
    return integers.member(a);
  },
  hash(seed) {
    counts.hash++;
    return integers.hash(seed);
  },
};

const now = (): number => Number(process.hrtime.bigint()) / 1e6;
const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
};
/** Runs `work`, and gives its result, its time in milliseconds and its group operations. */
async function measured<T>(work: () => T | Promise<T>): Promise<[T, number, Counts]> {
  counts = none();
  const start = now();
  const result = await work();
  return [result, now() - start, counts];
}

const [first = "1000", second = "1", third = "3", file] = process.argv.slice(2);
const seed = new TextEncoder().encode("measure");

if (third === "generators" && file !== undefined) {
  const found = await generators(integers, seed, Number(first), Number(second));
  writeFileSync(file, found.map((x) => x.toString(16)).join("\n") + "\n");
  process.exit(0);
}

const n = Number(first);
const width = Number(second);
const repeats = Number(third);
const stored =
  file !== undefined && existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => BigInt("0x" + line))
    : [];
const [elements, generatorsMs] =
  stored.length > n
    ? [stored.slice(0, n + 1), 0]
    : await measured(() => generators(group, seed, 0, n + 1));
if (file !== undefined && stored.length <= n)
  writeFileSync(file, elements.map((x) => x.toString(16)).join("\n") + "\n");

let secret = 0n;
for (const byte of crypto.getRandomValues(new Uint8Array(64)))
  secret = (secret << 8n) | BigInt(byte);
secret = 1n + (secret % (group.q - 1n));
const key = group.exp(group.g, secret);
const mix: Mix<bigint, bigint> = {
  group,
  commitment: await pedersenOver(group, seed, elements),
  key,
  context: seed,
};
// Fresh encryptions of g: the trivial ciphertext of g, re-encrypted.
const plain: Row<bigint>[] = Array.from({ length: n }, () =>
  Array.from({ length: width }, () => [1n, group.g] as const),
);
const input = shuffle(group, key, plain).rows;

const runs: Record<string, number>[] = [];
for (let run = 0; run < repeats; run++) {
  const [mixed, shuffleMs, shuffleOps] = await measured(() => shuffle(group, key, input));
  const [proof, proveMs, proveOps] = await measured(() =>
    proveShuffle(mix, 1, input, mixed.rows, mixed.witness),
  );
  const [inGroup, membersMs, membersOps] = await measured(() => listMembers(group, input));
  const [verdict, verifyMs, verifyOps] = await measured(() =>
    verifyShuffle(mix, 1, input, mixed.rows, proof, true),
  );
  if (!inGroup || !verdict.ok) throw Error("the honest shuffle was refused");
  const result = {
    rows: n,
    width,
    proofBytes: encodeProof(mix, proof).length,
    shuffleMs,
    proveMs,
    membersMs,
    verifyMs,
    shuffleMul: shuffleOps.mul + shuffleOps.expMul,
    proveMul: proveOps.mul + proveOps.expMul,
    membersMul: membersOps.mul + membersOps.expMul + steps(group.q) * membersOps.member,
    verifyMul: verifyOps.mul + verifyOps.expMul + steps(group.q) * verifyOps.member,
    verifyExp: verifyOps.exp,
    verifyMember: verifyOps.member,
  };
  runs.push(result);
  console.log(JSON.stringify({ run, ...result }));
}
const summary: Record<string, number> = { generatorsMs };
for (const name of Object.keys(runs[0] ?? {}))
  summary[name] = median(runs.map((r) => r[name] ?? 0));
console.log(JSON.stringify({ median: summary, node: process.version }));
