// Chapter 2.4 and chapter 7. The leaf commits to the canonical six fields,
// including the public projection, without the bundle's two-byte length.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { encode, type Limits, type Value } from "./reference/cbor.ts";
import {
  build,
  inclusionFrom,
  maxEntryBytes,
  printBundle,
  readBundle,
  verifyInclusion,
} from "./reference/log.ts";
import { askLean, hex, render, unhex } from "./cbor/lines.ts";

const limits: Limits = { depth: 16, size: maxEntryBytes + 1 };
const id = new Uint8Array(32).fill(0x11);
const bodyDigest = new Uint8Array(32).fill(0x22);
const example: Value[] = ["x", 1n, 0n, id, bodyDigest, []];
const requests: string[] = [];
const expected: string[] = [];

function bytes(value: Value): Uint8Array {
  const result = encode(limits, value);
  assert(result.ok);
  return result.bytes;
}

function compare(input: Uint8Array, bound: Limits, answer: string): void {
  requests.push(`log-entry ${bound.depth} ${bound.size} ${hex(input)}`);
  expected.push(answer);
}

function leaf(input: Uint8Array): Uint8Array {
  return createHash("sha256").update(Uint8Array.of(0)).update(input).digest();
}

function accept(fields: Value[]): Uint8Array {
  const input = bytes(fields);
  compare(input, limits, `accept ${input.length} ${hex(leaf(input))} ${render(fields)}`);
  return input;
}

function refuse(input: Uint8Array, code: string, bound: Limits = limits): void {
  compare(input, bound, "refuse " + code);
}

const first = accept(example);
// Fixed independently of either encoder. Each digest starts with 0x58 0x20.
assert.equal(hex(first), "86617801005820" + "11".repeat(32) + "5820" + "22".repeat(32) + "80");
const second = accept([
  "Z".repeat(64),
  (1n << 64n) - 1n,
  1n,
  id,
  bodyDigest,
  [[0n, "票", Uint8Array.of(0, 255)], []],
]);
const third = accept(["future:row-0.1_a", 0n, 0n, id, bodyDigest, [1n]]);
const entries = [first, second, third];
const bundle = printBundle(entries);
assert.deepEqual(readBundle(bundle), entries);
const log = build(entries);
const proof = inclusionFrom(log.hashes, 0, log.size);
const changed = accept(["x", 1n, 0n, id, bodyDigest, [1n]]);
for (const input of [first, changed]) {
  assert.equal(verifyInclusion(0, log.size, leaf(input), proof, log.root), input === first);
}

refuse(bytes([""]), "encoding.token");
refuse(unhex("1c"), "encoding.reserved");
refuse(unhex("ff"), "encoding.major-type");
refuse(first.slice(0, -1), "encoding.truncated");
refuse(Uint8Array.of(...first, 0), "encoding.trailing");
refuse(unhex("8661781801" + hex(first.slice(4))), "encoding.not-shortest");
refuse(first, "encoding.size", { ...limits, size: first.length - 1 });
refuse(second, "encoding.depth", { ...limits, depth: 2 });
refuse(bytes(example.slice(1)), "encoding.shape");
refuse(bytes([...example, []]), "encoding.shape");
for (const [index, value, code] of [
  [0, "", "encoding.token"],
  [0, "bad name", "encoding.token"],
  [0, "x".repeat(65), "encoding.token"],
  [0, 1n, "encoding.shape"],
  [1, "1", "encoding.shape"],
  [2, 2n, "encoding.shape"],
  [3, id.slice(1), "encoding.shape"],
  [4, new Uint8Array(33), "encoding.shape"],
  [5, "public", "encoding.shape"],
] as const) {
  const row = example.slice();
  row[index] = value;
  refuse(bytes(row), code);
}

// One byte string in the public array adds its three-byte CBOR head.
const padded = (length: number): Value[] => [
  "x",
  1n,
  0n,
  id,
  bodyDigest,
  [new Uint8Array(length - first.length - 3)],
];
assert.equal(accept(padded(maxEntryBytes)).length, maxEntryBytes);
refuse(bytes(padded(maxEntryBytes + 1)), "row.oversize", { depth: 0, size: 0 });

const answers = askLean(requests);
for (const [i, answer] of expected.entries()) assert.equal(answers[i], answer, `entry ${i}`);
console.log(
  `Lean matched the expected answers for ${requests.length} log entries, refusals and leaf hashes.`,
);
