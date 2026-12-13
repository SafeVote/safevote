// Public deterministic integer TW oracle at the first 1-column proof over 1 MiB.
// node tests/large-shuffle-vector.ts [output-directory]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Row } from "../engine/shuffle.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, P, Q, pow } from "./reference/group.ts";
import { treeHash } from "./reference/log.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";
import { encodeRows, shuffleVector } from "./shuffle-transcript-vector.ts";

const rows = 955;
const directory = process.argv[2] ?? "build/paired/large-shuffle";
assert(process.argv.length <= 3, "expected at most one output directory");
mkdirSync(directory, { recursive: true });
const sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest();
const point = (n: bigint) => bigEndian(n, 512);
const context = {
  code: Buffer.alloc(32, 1),
  canvassRoot: Buffer.alloc(32, 2),
  unit: Buffer.alloc(32, 3),
  stage: 0n,
  mixer: 1n,
  input: Buffer.alloc(32, 4),
};
function cbor(value: Value) {
  const result = encode({ size: 8 << 20, depth: 16 }, value);
  assert(result.ok);
  return result.bytes;
}
let start = performance.now();
const phases: Record<string, number> = {};
function completed(phase: string) {
  const now = performance.now();
  phases[phase] = Math.round(now - start);
  start = now;
  console.error(phase, phases[phase], "ms");
}
const key = pow(G, 19n);
// Alternate the two legal marks; each row has its own public fixture nonce.
const inputs: Row<bigint>[] = Array.from({ length: rows }, (_, i) => {
  const nonce = fromBigEndian(sha("safevote/955-row-oracle/nonce/" + i)) % Q;
  assert(nonce > 0n);
  return [[pow(G, nonce), (pow(key, nonce) * (i % 2 === 0 ? 1n : G)) % P]];
});
assert.equal(new Set(inputs.map((row) => row[0]?.[0])).size, rows);
completed("ballots");
const result = await shuffleVector(context, key, inputs, ["955-row-oracle"], completed);
assert.equal(result.proofBytes.length, 1048774);
const { proofBytes } = result;
assert.equal(
  sha(proofBytes).toString("hex"),
  "6d07920c7da3fd6182744d8ec4d441a3890092ea9bed84b388752581ffc4609d",
);
const chunks = [proofBytes.subarray(0, 1 << 20), proofBytes.subarray(1 << 20)];
const files: Record<string, Uint8Array> = {
  "code.bin": context.code,
  "root.bin": context.canvassRoot,
  "unit.bin": context.unit,
  "input.bin": context.input,
  "key.bin": point(key),
  "before.cbor": cbor(encodeRows(inputs)),
  "after.cbor": cbor(encodeRows(result.outputs)),
  "bases.cbor": cbor(result.bases.map(point)),
  "proof.cbor": proofBytes,
  "proof-root.bin": treeHash(chunks),
};
const hashes: Record<string, string> = {};
for (const [name, bytes] of Object.entries(files)) {
  writeFileSync(join(directory, name), bytes);
  hashes[name] = sha(bytes).toString("hex");
}
writeFileSync(
  join(directory, "manifest.json"),
  JSON.stringify({ rows, width: 1, proofBytes: proofBytes.length, hashes }, null, 2) + "\n",
);
completed("write");
console.log(
  JSON.stringify({
    rows,
    width: 1,
    proofBytes: proofBytes.length,
    phases,
    node: process.version,
    peakKiB: process.resourceUsage().maxRSS,
  }),
);
