// Ephemeral signed integer mix files. Run node tests/generate-ceremony.ts --mix-file.
import assert from "node:assert/strict";
import type { Row } from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { G, pow, Q } from "./reference/group.ts";
import { sha256, treeHash } from "./reference/log.ts";
import { encodeRows, shuffleInputs, shuffleVector } from "./shuffle-transcript-vector.ts";
import type { fixtureKey } from "./sig/composite.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const limits = { depth: 16, size: 1 << 20 };
function bytes(value: Value): Uint8Array {
  const result = encode(limits, value);
  assert(result.ok);
  return result.bytes;
}
function tagged(tag: string, fields: Value[]): Buffer {
  return Buffer.concat([Buffer.from("sv2/" + tag + "\0"), bytes(fields)]);
}
function changedSum(proof: Uint8Array): Uint8Array {
  const result = decode(limits, proof);
  assert(result.ok && Array.isArray(result.value));
  const fields: readonly Value[] = result.value;
  const sum = fields[3];
  assert(sum instanceof Uint8Array && sum.length === 32);
  return bytes(fields.with(3, bigEndian((fromBigEndian(sum) + 1n) % Q, 32)));
}

interface MixFileStage {
  entry: Uint8Array;
  body: Uint8Array;
  chunks: Uint8Array[];
  proof: Uint8Array;
}
interface MixFileChain {
  original: Uint8Array;
  files: [MixFileStage, MixFileStage];
  finalRows: Row<bigint>[];
  finalId: Uint8Array;
  substituteProof(): Uint8Array[];
}

export async function signedMixFileChain(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
  canvassRoot: Uint8Array,
  selected?: { unit: Uint8Array; trackers: Uint8Array[]; rows: Row<bigint>[] },
): Promise<MixFileChain> {
  const unit = selected?.unit ?? Buffer.alloc(32, 3);
  const trackers = selected?.trackers ?? [5, 6, 7].map((b) => Buffer.alloc(32, b));
  const key = pow(G, polynomial(0n));
  const original = selected?.rows ?? shuffleInputs(key);
  assert(original.length > 0 && original.length === trackers.length);
  const firstInput = sha256(tagged("mix-input", [code, unit, trackers]));

  async function stage(index: number, input: Uint8Array, rows: readonly Row<bigint>[]) {
    const number = BigInt(index);
    const mixer = number + 1n;
    const { outputs, proofBytes } = await shuffleVector(
      { code, canvassRoot, unit, stage: number, mixer, input },
      key,
      rows,
      [code, number, input],
    );
    const encoded = encodeRows(outputs);
    const chunks = [encoded.slice(0, 1), encoded.slice(1)]
      .filter((chunk) => chunk.length > 0)
      .map(bytes);
    const projection = [unit, number, mixer];
    function signProof(proof: Uint8Array) {
      const [n, w] = [BigInt(rows.length), BigInt(item(rows, 0).length)];
      // Both small proofs fit one RFC 9162 leaf. The hash includes its 0x00 prefix.
      assert(proof.length > 0 && proof.length <= 1 << 20);
      const descriptor = [n, w, BigInt(proof.length), treeHash([proof])];
      const fields = [...projection, input, chunks.map((chunk) => sha256(chunk)), descriptor];
      const message = tagged("id", [code, "mix-row", 2n, fields]);
      const id = sha256(message);
      const signature = item(signers, index).sign(message, Buffer.from("sv2/mldsa65-p384/mix-row"));
      const body = bytes([...fields, signature.sig]);
      const entry = bytes(["mix-row", 2n, 1n, id, sha256(body), projection]);
      return { id, entry, body };
    }
    const signed = signProof(proofBytes);
    return {
      outputs,
      file: { entry: signed.entry, body: signed.body, chunks, proof: proofBytes },
      signProof,
      id: signed.id,
    };
  }
  const first = await stage(0, firstInput, original);
  const second = await stage(1, first.id, first.outputs);
  const files: [MixFileStage, MixFileStage] = [first.file, second.file];
  return {
    original: bytes(encodeRows(original)),
    files,
    finalRows: second.outputs,
    finalId: second.id,
    substituteProof() {
      const changed = changedSum(second.file.proof);
      const signed = second.signProof(changed);
      assert.notDeepEqual(signed.id, second.id);
      return [signed.entry, signed.body, changed];
    },
  };
}

/** Three rows, two columns, two independent guardians. After the original rows,
 * emit (entry,body,output0,output1,proof) for each stage and (entry,body,proof)
 * for the alternative second stage, which keeps the same ciphertext output. */
export async function mixFileVectors(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
): Promise<Uint8Array[]> {
  const chain = await signedMixFileChain(code, signers, polynomial, Buffer.alloc(32, 2));
  return [
    chain.original,
    ...chain.files.flatMap((f) => [f.entry, f.body, ...f.chunks, f.proof]),
    ...chain.substituteProof(),
  ];
}
