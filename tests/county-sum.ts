// Independent integer sum for the --county-packet fixture. Its public test
// encryption key is g^7. Only the four mark columns enter the signed sum.
import assert from "node:assert/strict";
import type { Row } from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import type { Value } from "./reference/cbor.ts";
import { G, P, pow } from "./reference/group.ts";
import { bigEndian } from "./sig/harness.ts";

export function countySum(
  rows: readonly Row<bigint>[],
  root: Uint8Array,
  sharesFor: (aggregate: Uint8Array[], root: Uint8Array, nonceBase: bigint) => Value,
): Value {
  assert(rows.length >= 2);
  assert.equal(root.length, 32);
  const totals = [BigInt(rows.length - 1), 0n, 0n, 1n];
  const products = totals.map(() => ({ alpha: 1n, beta: 1n }));
  for (const row of rows) {
    assert.equal(row.length, 5, "four mark ciphertexts followed by one write-in text ciphertext");
    for (const [column, product] of products.entries()) {
      const [alpha, beta] = item(row, column);
      product.alpha = (product.alpha * alpha) % P;
      product.beta = (product.beta * beta) % P;
    }
  }
  const aggregates = products.flatMap(({ alpha, beta }, column) => {
    assert.equal(
      beta,
      (pow(alpha, 7n) * pow(G, item(totals, column))) % P,
      "aggregate must encrypt the announced county total",
    );
    return [bigEndian(alpha, 512), bigEndian(beta, 512)];
  });
  const cells = [["ward", "voter"]];
  return [[cells, BigInt(rows.length), totals, sharesFor(aggregates, root, 100n)]];
}
