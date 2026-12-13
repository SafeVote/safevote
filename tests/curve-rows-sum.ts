// One counted public test ballot under f(x)=1+x. Reuse its actual ciphertexts
// in both guardians' column-opening proofs and in each re-signed control.
import assert from "node:assert/strict";
import { createECDH, createHash } from "node:crypto";
import type { Context } from "./curve-row-context.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { G, P, pow, Q } from "./reference/group.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { curves } from "./sig/ecdsa.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

function list(value: Value): readonly Value[] {
  assert(typeof value !== "string" && typeof value !== "bigint" && !(value instanceof Uint8Array));
  return value;
}
function preimage(label: string, fields: Value[]): Buffer {
  return Buffer.concat([Buffer.from("sv2/" + label + "\0"), cbor(fields)]);
}
type Opening = [factor: Uint8Array, proof: [challenge: Uint8Array, response: Uint8Array]];
type Share = [index: bigint, openings: Opening[]];

export function addSumRows(
  c: Context,
  part: Buffer,
  canvassRoot: Buffer,
  credential: Buffer,
): void {
  const decoded = decode({ depth: 16, size: part.length }, part);
  assert(decoded.ok && canvassRoot.length === 32);
  const [contest, cells] = list(decoded.value);
  assert(contest === "city" && cells !== undefined);
  const marks = [1n, 0n];
  const columns = list(cells);
  assert.equal(columns.length, marks.length);
  const p384 = curves.find((s) => s.name === "p384");
  assert(p384);
  const q = c.curve ? p384.n : Q;
  const mod = (n: bigint) => ((n % q) + q) % q;
  const scalar = (n: bigint) => bigEndian(mod(n), c.curve ? 48 : 32);
  function point(n: bigint): Uint8Array {
    const k = mod(n);
    if (!c.curve) return bigEndian(pow(G, k), 512);
    if (!k) return Buffer.alloc(49);
    const ec = createECDH("secp384r1");
    ec.setPrivateKey(bigEndian(k, 48));
    return ec.getPublicKey(undefined, "compressed");
  }
  function challenge(label: string, fields: Value[]): bigint {
    return (
      fromBigEndian(
        createHash(c.curve ? "sha512" : "sha256")
          .update(preimage(label, fields))
          .digest(),
      ) % q
    );
  }
  // The P-384 fixture publishes its seed and derives each pad as r*G.
  // Verify the opened ciphertext before using r to compute multiples of that pad.
  const handle = sha(Buffer.from("canvass fixture handle"));
  const hb = sha(preimage("ballot", [c.code, ["public", handle], sha(credential), 1n, "west"]));
  const seed = sha(Buffer.from("curve-row-part seed"));
  const parts = columns.map((column, j) => {
    const [a, b] = list(column);
    assert(a instanceof Uint8Array && b instanceof Uint8Array);
    const mark = item(marks, j);
    const r = c.curve ? challenge("nonce", [seed, hb, contest, BigInt(j), "enc"]) : 0n;
    if (c.curve) {
      assert(Buffer.from(a).equals(point(r)) && Buffer.from(b).equals(point(r + mark)));
    } else {
      assert(
        a.length === 512 &&
          b.length === 512 &&
          fromBigEndian(b) === (fromBigEndian(a) * pow(G, mark)) % P,
      );
    }
    return {
      a,
      b,
      padTimes: (k: bigint) => (c.curve ? point(r * k) : bigEndian(pow(fromBigEndian(a), k), 512)),
    };
  });
  const shares: Share[] = [1n, 2n].map((i) => {
    const secret = 1n + i;
    const openings: Opening[] = parts.map(({ a, b, padTimes }, j) => {
      const factor = padTimes(secret);
      const pos = ["sum", contest, 0n, BigInt(j)];
      const u = 100n + BigInt(j) + 2n * i; // Public proof witness for this test election.
      const h = challenge("share", [
        c.code,
        canvassRoot,
        pos,
        i,
        point(secret),
        [a, b],
        factor,
        [point(u), padTimes(u)],
      ]);
      return [factor, [scalar(h), scalar(u - h * secret)]];
    });
    return [i, openings];
  });
  function sign(label: string, totals: bigint[], opening: Share[]): void {
    const group: Value = [[["ward", "voter"]], 1n, totals, opening];
    const projection: Value[] = ["city", "sum"];
    const statement: Value[] = [...projection, [group], []];
    const sig = c.canvassRecord.sign(
      preimage("id", [c.code, "count-row", 1n, statement]),
      Buffer.from("sv2/mldsa65-p384-slh192s/count-row"),
    ).sig;
    c.row("count-row", true, statement, projection, [...statement, [[0n, sig]]], label);
  }
  sign("sum-count", marks, shares);
  sign("sum-count-wrong-total", marks.toReversed(), shares);
  const [index, openings] = item(shares, 0);
  const [factor, [h, v]] = item(openings, 0);
  const damaged: Opening = [factor, [h, scalar(fromBigEndian(v) + 1n)]];
  sign("sum-count-damaged-proof", marks, shares.with(0, [index, openings.with(0, damaged)]));
  sign("sum-count-missing-guardian", marks, shares.slice(0, 1));
}
