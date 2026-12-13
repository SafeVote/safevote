// Independent guardian openings of the supplied final ciphertexts.
// The standalone regression uses an explicit public test polynomial and matrix.
import assert from "node:assert/strict";
import type { Row } from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, Q, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import type { fixtureKey } from "./sig/composite.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

function bytes(v: Value, size = 1 << 20): Uint8Array {
  const raw = encode({ depth: 16, size }, v);
  assert(raw.ok);
  return raw.bytes;
}
const message = (label: string, v: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + label + "\0"), bytes(v)]);
const point = (x: bigint) => bigEndian(x, 512);
const scalar = (x: bigint) => bigEndian(((x % Q) + Q) % Q, 32);

export function openRowVectors(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
  anchor?: {
    canvassRoot: Uint8Array;
    finalStageId: Uint8Array;
    unit?: Uint8Array;
    finalRows?: readonly Row<bigint>[];
    /** Rows per signed opening chunk; omitted fixtures keep their first-row split. */
    chunkRows?: number;
  },
): Uint8Array[] {
  const root = anchor?.canvassRoot ?? Buffer.alloc(32, 2),
    unit = anchor?.unit ?? Buffer.alloc(32, 3),
    final = anchor?.finalStageId ?? Buffer.alloc(32, 4);
  const chunkRows = anchor?.chunkRows;
  if (chunkRows !== undefined) {
    assert(
      Number.isSafeInteger(chunkRows) && chunkRows > 0,
      "expected a positive opening chunk size",
    );
  }
  function factors(i: bigint, r: number, t: number, bad: boolean) {
    const exponent = 11n + 2n * BigInt(r) + BigInt(t);
    const mark = t === 0 ? 1n : BigInt(65 + r) * 256n;
    const [a, b] = anchor?.finalRows
      ? item(item(anchor.finalRows, r), t)
      : [pow(G, exponent), pow(G, polynomial(0n) * exponent + mark)];
    const secret = polynomial(i);
    const ct = [point(a), point(b)];
    const f = point(pow(a, secret));
    const w = anchor?.finalRows
      ? fromBigEndian(
          sha256(message("test-open-share-mask", [code, root, final, i, BigInt(r), BigInt(t)])),
        ) % Q
      : 101n * i + exponent;
    const fields = [
      code,
      root,
      ["open", unit, BigInt(r), BigInt(t)],
      i,
      point(pow(G, secret)),
      ct,
      f,
      [point(pow(G, w)), point(pow(a, w))],
    ];
    const c = fromBigEndian(sha256(message("share", fields))) % Q;
    return [f, [scalar(c), scalar(w - c * secret + (bad ? 1n : 0n))]];
  }
  type Variant = "good" | "wrong-key" | "proof" | "damaged-signature" | "short" | "wrong-public";
  function row(index: number, variant: Variant = "good"): Uint8Array[] {
    const i = BigInt(index);
    const n = anchor?.finalRows?.length ?? 3;
    const chunks: Uint8Array[] = [];
    for (let start = 0; start < n;) {
      const count = Math.min(chunkRows ?? (start === 0 ? 1 : n), n - start);
      const chunk = Array.from({ length: count }, (_, offset) => {
        const r = start + offset;
        const cells = Array.from(
          { length: anchor?.finalRows ? item(anchor.finalRows, r).length : 2 },
          (_column, t) => factors(i, r, t, variant === "proof" && r === 2 && t === 1),
        );
        if (variant === "short" && r === 1) cells.pop();
        return cells;
      });
      chunks.push(bytes(chunk, 16 << 20));
      start += count;
    }
    const statement = [unit, i, final, chunks.map((b) => sha256(b))];
    const input = message("id", [code, "open-row", 1n, statement]);
    const signature = Buffer.from(
      item(signers, variant === "wrong-key" ? 1 : index - 1).sign(
        input,
        Buffer.from("sv2/mldsa65-p384/open-row"),
      ).sig,
    );
    if (variant === "damaged-signature") signature[0] = signature.readUInt8(0) ^ 1;
    const body = bytes([...statement, signature]);
    return [
      bytes([
        "open-row",
        1n,
        1n,
        sha256(input),
        sha256(body),
        [unit, variant === "wrong-public" ? 3n : i],
      ]),
      body,
      ...chunks,
    ];
  }
  const quorum = [...row(1), ...row(2)];
  if (anchor) return quorum;
  return [
    ...quorum,
    ...row(3),
    ...row(1, "wrong-key"),
    ...row(1, "proof"),
    ...row(1, "damaged-signature"),
    ...row(1, "short"),
    ...row(1, "wrong-public"),
  ];
}
