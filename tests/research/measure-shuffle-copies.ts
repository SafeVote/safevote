// Standalone, bounded measurement. No election files, service or network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import {
  encodeProof,
  pedersen,
  proveShuffle,
  shuffleWith,
  verifyShuffle,
  type Row,
} from "../../engine/shuffle.ts";
import { integers as group } from "../../engine/shuffle/integers.ts";
import { item } from "../helpers.ts";
import { proveCopies, verifyCopies, type Statement } from "./shuffle-copies.ts";

const rows = [
  [1n, 0n, 0x4164n, 0x6100n],
  [0n, 1n, 0n, 0n],
  [0n, 1n, 0x4c69n, 0n],
  [1n, 0n, 0n, 0n],
];
const context = createHash("sha256").update("public synthetic mix, test stage 1").digest();
const key = group.exp(group.g, 17n);
const permutation = [2, 0, 3, 1];
const member = (a: bigint) => group.member(a);
async function clock<T>(work: () => T | Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const result = await work();
  return [result, Math.round(performance.now() - start)];
}
for (const width of [1, 4]) {
  const input: Row<bigint>[] = rows.map((row, i) =>
    row.slice(0, width).map((m, t) => {
      const r = 19n + BigInt(i * width + t);
      return [group.exp(group.g, r), group.exp(group.g, m + 17n * r)];
    }),
  );
  const witness = {
    permutation,
    randomness: rows.map((_, i) =>
      Array.from({ length: width }, (_v, t) => 53n + BigInt(i * width + t)),
    ),
  };
  const output = shuffleWith(group, key, input, witness);
  const s: Statement = { context, key, input, output };
  for (const mode of ["whole", "combined"] as const) {
    const [proof, proveMs] = await clock(() => proveCopies(s, mode, witness));
    const [valid, verifyMs] = await clock(() => verifyCopies(s, mode, proof));
    assert(valid);
    console.log(
      JSON.stringify({ rows: 4, width, mode, bits: 128, bytes: proof.length, proveMs, verifyMs }),
    );
    const changed = Buffer.from(proof);
    // Copy the first source index to the second row of the disclosed permutation.
    changed.copy(changed, 32 + 4 + 32 * (mode === "whole" ? width : 1), 32, 36);
    assert(!verifyCopies(s, mode, changed));
    assert(!verifyCopies(s, mode, proof.subarray(1)));
    const scalar = Buffer.from(proof);
    scalar.fill(255, 36, 68);
    assert(!verifyCopies(s, mode, scalar));
    const scope = Buffer.from(context);
    scope[0] = scope.readUInt8(0) ^ 1;
    assert(!verifyCopies({ ...s, context: scope }, mode, proof));
    if (width === 4) {
      // Swap just one text cell between two rows. Column totals remain identical.
      const changedRows = output.map((row) => row.slice());
      item(changedRows, 0)[2] = item(item(output, 1), 2);
      item(changedRows, 1)[2] = item(item(output, 0), 2);
      assert(!verifyCopies({ ...s, output: changedRows }, mode, proof));
      // Even a new proof made with the original witness must refuse the regrouping.
      const regrouped = { ...s, output: changedRows };
      assert(!verifyCopies(regrouped, mode, proveCopies(regrouped, mode, witness)));
    }
  }
  const [commitment, setupMs] = await clock(() => pedersen(group, context, 4));
  const mix = { group, commitment, key, context };
  const [proof, proveMs] = await clock(() => proveShuffle(mix, 1, input, output, witness));
  const [verdict, verifyMs] = await clock(async () => {
    assert(input.every((row) => row.every(([a, b]) => member(a) && member(b))));
    return verifyShuffle(mix, 1, input, output, proof, true);
  });
  assert(verdict.ok);
  console.log(
    JSON.stringify({
      rows: 4,
      width,
      mode: "tw-research",
      bits: group.challengeBits,
      bytes: encodeProof(mix, proof).length,
      setupMs,
      proveMs,
      verifyMs,
    }),
  );
}
console.log(
  JSON.stringify({
    node: process.version,
    arch: process.arch,
    platform: process.platform,
    cpu: cpus()[0]?.model,
  }),
);
