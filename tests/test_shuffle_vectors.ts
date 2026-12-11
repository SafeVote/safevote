// The public Verificatum proofs use a different group and Fiat–Shamir transcript.
// Compare their five published announcement families with the shared shuffle equations.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  commitmentsOf,
  pedersenOver,
  type Group,
  type Row,
  type ShuffleProof,
} from "../engine/shuffle.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { modPow } from "./mod-pow.ts";
import { bigEndian } from "./sig/harness.ts";

const number = (v: unknown) => BigInt("0x" + textOf(v));
const list = (v: unknown) => itemsOf(v).map(number);

async function compare(name: string, rows: number, width: number, digest: string) {
  const data = readFileSync(new URL("./shuffle/vectors/" + name + ".json", import.meta.url));
  assert.equal(createHash("sha256").update(data).digest("hex"), digest);
  const d = fieldsOf(parse(data.toString("utf8")));
  assert.equal(d["rows"], rows);
  assert.equal(d["width"], width);
  const p = number(d["p"]),
    q = number(d["q"]);
  const bytes = Math.ceil(p.toString(2).length / 8);
  const group: Group<bigint> = {
    name,
    q,
    bytes,
    challengeBits: 256,
    one: 1n,
    g: number(d["g"]),
    mul: (a, b) => (a * b) % p,
    exp: (a, e) => modPow(a, e, p),
    equal: (a, b) => a === b,
    member: (a) => a > 0n && a < p && modPow(a, q, p) === 1n,
    encode: (a) => Uint8Array.from(bigEndian(a, bytes)),
    hash: () => Promise.reject(Error("Expected the public Verificatum generators")),
  };
  const h = list(d["h"]);
  const context = new TextEncoder().encode(name);
  const commitment = await pedersenOver(group, context, [item(h, 0), ...h]);
  const mix = { group, commitment, key: number(d["y"]), context };
  function ciphertexts(a: unknown, b: unknown): Row<bigint>[] {
    const left = itemsOf(a).map(list),
      right = itemsOf(b).map(list);
    for (const part of [left, right]) {
      assert.equal(part.length, width);
      for (const column of part) assert.equal(column.length, rows);
    }
    return Array.from({ length: rows }, (_, i) =>
      left.map((c, j) => [item(c, i), item(item(right, j), i)] as const),
    );
  }
  const input = ciphertexts(d["U"], d["V"]),
    output = ciphertexts(d["Up"], d["Vp"]);
  const minus = (v: bigint) => (q - v) % q;
  const proof: ShuffleProof<bigint> = {
    permutation: list(d["u"]),
    chain: list(d["B"]),
    challenge: minus(number(d["v"])),
    sum: number(d["kC"]),
    product: number(d["kD"]),
    weighted: number(d["kA"]),
    columns: list(d["kF"]).map(minus),
    links: list(d["kB"]),
    permuted: list(d["kE"]),
  };
  const batch = list(d["e"]);
  const t = commitmentsOf(mix, input, output, proof, batch);
  const left = list(d["FpU"]),
    right = list(d["FpV"]);
  assert.equal(t.t1, number(d["Cp"]));
  assert.equal(t.t2, number(d["Dp"]));
  assert.equal(t.t3, number(d["Ap"]));
  assert.deepEqual(
    t.t4,
    left.map((a, j) => [a, item(right, j)]),
  );
  assert.deepEqual(t.links, list(d["Bp"]));
  const changed = {
    ...proof,
    permuted: proof.permuted.with(0, (item(proof.permuted, 0) + 1n) % q),
  };
  const altered = commitmentsOf(mix, input, output, changed, batch);
  assert.notEqual(altered.t3, t.t3);
  assert.notDeepEqual(altered.t4, t.t4);
}
await compare("MODP", 10, 1, "29071fb7f9baaeecf349cc89520457d8957b07cd29ef4aa710a0a22e32fc8c13");
await compare("MODPw3", 100, 3, "9037fb3538312c3a8bed5b3dba58e7dbb7cbe4c6cf517dbe2382eb5ed612aa92");
console.log(
  "Both Verificatum vectors reproduce every announcement and distinguish a changed response.",
);
