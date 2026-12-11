// Signed mix-row envelopes for the two-of-three ceremony. Their opaque proof
// bytes exercise authentication and linking only. Neither stage proves a shuffle.
import assert from "node:assert/strict";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import type { fixtureKey } from "./sig/composite.ts";
import { bigEndian } from "./sig/harness.ts";

function bytes(value: Value) {
  const encoded = encode({ depth: 16, size: 1 << 20 }, value);
  assert(encoded.ok);
  return encoded.bytes;
}
const message = (label: string, fields: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + label + "\0"), bytes(fields)]);

export function mixRowVectors(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
  selection: "all" | "valid-chain" = "all",
): Uint8Array[] {
  const unit = Buffer.alloc(32, 3);
  const trackers = [5, 6, 7].map((octet) => Buffer.alloc(32, octet));
  const initial = sha256(message("mix-input", [code, unit, trackers]));
  const publicExponent = polynomial(0n);
  const rows = [0, 1, 2].map((r) =>
    [0, 1].map((column) => {
      const nonce = BigInt(11 + 2 * r + column);
      const value = column === 0 ? 1n : BigInt((65 + r) * 256);
      return [
        bigEndian(pow(G, nonce), 512),
        bigEndian(pow(G, publicExponent * nonce + value), 512),
      ];
    }),
  );
  type Variant =
    | "valid"
    | "wrong-key"
    | "damaged-signature"
    | "wrong-public"
    | "short-row"
    | "not-member";
  function stage(index: number, mixer: number, input: Uint8Array, variant: Variant = "valid") {
    const second = item(rows, 1);
    const third = item(rows, 2);
    const last =
      variant === "not-member"
        ? [[new Uint8Array(512), new Uint8Array(512)], item(third, 1)]
        : third;
    const chunks = [
      bytes([item(rows, 0)]),
      bytes([variant === "short-row" ? second.slice(0, 1) : second, last]),
    ];
    const outputDigests = chunks.map((chunk) => sha256(chunk));
    const proof = Uint8Array.of(0xf0, index);
    const fields = [unit, BigInt(index), BigInt(mixer), input, outputDigests, proof];
    const statement = message("id", [code, "mix-row", 1n, fields]);
    const id = sha256(statement);
    const signer = item(signers, variant === "wrong-key" ? 1 : mixer - 1);
    const signature = Buffer.from(
      signer.sign(statement, Buffer.from("sv2/mldsa65-p384/mix-row")).sig,
    );
    if (variant === "damaged-signature") signature[0] = signature.readUInt8(0) ^ 1;
    const body = bytes([...fields, signature]);
    const projection = [
      unit,
      BigInt(variant === "wrong-public" ? index + 1 : index),
      BigInt(mixer),
    ];
    const entry = bytes(["mix-row", 1n, 1n, id, sha256(body), projection]);
    return { id, attachment: [entry, body, ...chunks] };
  }
  const first = stage(0, 1, initial);
  const chain = [...first.attachment, ...stage(1, 2, first.id).attachment];
  if (selection === "valid-chain") return chain;
  return [
    ...chain,
    ...stage(0, 1, initial, "wrong-key").attachment,
    ...stage(0, 1, initial, "damaged-signature").attachment,
    ...stage(0, 1, initial, "wrong-public").attachment,
    ...stage(0, 1, Buffer.alloc(32, 9)).attachment,
    ...stage(0, 1, initial, "short-row").attachment,
    ...stage(1, 1, first.id).attachment,
    ...stage(1, 2, initial).attachment,
    ...stage(1, 2, first.id, "not-member").attachment,
  ];
}
