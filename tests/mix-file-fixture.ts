// Ephemeral signed integer mix files. Run node tests/generate-ceremony.ts --mix-file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Row } from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { G, pow, Q } from "./reference/group.ts";
import { sha256, treeHash } from "./reference/log.ts";
import {
  arrayHeader,
  encodeRows,
  shuffleInputs,
  shuffleVector,
} from "./shuffle-transcript-vector.ts";
import { parallelGenerators } from "./shuffle/vector-pool.ts";
import type { fixtureKey } from "./sig/composite.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const limits = { depth: 16, size: 1 << 20 };
const proofChunkBytes = 1 << 20;
const outputChunkBytes = 16 << 20;

function bytes(value: Value, size = limits.size): Uint8Array {
  const result = encode({ ...limits, size }, value);
  assert(result.ok);
  return result.bytes;
}
function tagged(tag: string, fields: Value[]): Buffer {
  return Buffer.concat([Buffer.from("sv2/" + tag + "\0"), bytes(fields)]);
}
/** Ordered RFC 9162 leaves for one complete canonical proof file. */
export function proofChunks(proof: Uint8Array): Uint8Array[] {
  assert(proof.length > 0, "empty mix proof");
  const chunks = [];
  for (let start = 0; start < proof.length; start += proofChunkBytes) {
    chunks.push(proof.subarray(start, start + proofChunkBytes));
  }
  return chunks;
}

function trackerDigest(
  code: Uint8Array,
  unit: Uint8Array,
  trackers: readonly Uint8Array[],
): Buffer {
  const digest = createHash("sha256")
    .update("sv2/mix-input\0")
    .update(arrayHeader(3))
    .update(bytes(code))
    .update(bytes(unit))
    .update(arrayHeader(trackers.length));
  for (const tracker of trackers) {
    assert.equal(tracker.length, 32);
    digest.update(bytes(tracker));
  }
  return digest.digest();
}

function encodeChunks(rows: readonly Row<bigint>[], chunkRows: number | undefined): Uint8Array[] {
  if (chunkRows === undefined) {
    // Preserve the original first-row / remaining-rows split for the existing fixtures.
    const chunks = [rows.slice(0, 1), rows.slice(1)];
    return chunks.filter((chunk) => chunk.length > 0).map((chunk) => bytes(encodeRows(chunk)));
  }
  const chunks = [];
  for (let start = 0; start < rows.length; start += chunkRows) {
    const chunk = rows.slice(start, start + chunkRows);
    chunks.push(bytes(encodeRows(chunk), outputChunkBytes));
  }
  return chunks;
}

function changedSum(proof: Uint8Array): Uint8Array {
  const result = decode({ ...limits, size: proof.length }, proof);
  assert(result.ok && Array.isArray(result.value));
  const fields: readonly Value[] = result.value;
  const sum = fields[3];
  assert(sum instanceof Uint8Array && sum.length === 32);
  return bytes(fields.with(3, bigEndian((fromBigEndian(sum) + 1n) % Q, 32)), proof.length);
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
  selected?: { unit: Uint8Array; trackers: Uint8Array[]; rows: Row<bigint>[]; chunkRows?: number },
): Promise<MixFileChain> {
  const unit = selected?.unit ?? Buffer.alloc(32, 3);
  const trackers = selected?.trackers ?? [5, 6, 7].map((b) => Buffer.alloc(32, b));
  const key = pow(G, polynomial(0n));
  const original = selected?.rows ?? shuffleInputs(key);
  assert(original.length > 0 && original.length === trackers.length);
  const chunkRows = selected?.chunkRows;
  if (chunkRows !== undefined) {
    assert(Number.isSafeInteger(chunkRows) && chunkRows > 0, "expected a positive row count");
    const width = item(original, 0).length;
    assert(width > 0 && width <= 256 && original.every((row) => row.length === width));
    const count = Math.min(chunkRows, original.length);
    // A CBOR ciphertext consists of a pair header and two 512-byte strings.
    const rowBytes = arrayHeader(width).length + width * 1031;
    assert(
      arrayHeader(count).length + count * rowBytes <= outputChunkBytes,
      "oversized output chunk",
    );
  }
  const firstInput = trackerDigest(code, unit, trackers);

  async function stage(index: number, input: Uint8Array, rows: readonly Row<bigint>[]) {
    const number = BigInt(index);
    const mixer = number + 1n;
    const county = rows.length === 48_898;
    let started = performance.now();
    function progress(phase: string) {
      const now = performance.now();
      console.error(`county mix stage ${index}: ${phase} (${Math.round(now - started)} ms)`);
      started = now;
    }
    if (county) console.error(`county mix stage ${index}: starting ${rows.length} rows`);
    const { outputs, proofBytes } = await shuffleVector(
      { code, canvassRoot, unit, stage: number, mixer, input },
      key,
      rows,
      [code, number, input],
      county ? progress : undefined,
      chunkRows !== undefined && rows.length >= 65 ? parallelGenerators : undefined,
    );
    const chunks = encodeChunks(outputs, chunkRows);
    const projection = [unit, number, mixer];
    function signProof(proof: Uint8Array) {
      const [n, w] = [BigInt(rows.length), BigInt(item(rows, 0).length)];
      const descriptor = [n, w, BigInt(proof.length), treeHash(proofChunks(proof))];
      const fields = [...projection, input, chunks.map((chunk) => sha256(chunk)), descriptor];
      const message = tagged("id", [code, "mix-row", 2n, fields]);
      const id = sha256(message);
      const signature = item(signers, index).sign(message, Buffer.from("sv2/mldsa65-p384/mix-row"));
      const body = bytes([...fields, signature.sig]);
      const entry = bytes(["mix-row", 2n, 1n, id, sha256(body), projection]);
      return { id, entry, body };
    }
    const signed = signProof(proofBytes);
    if (county) progress("signed files");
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
  let originalBytes = chunkRows === undefined ? bytes(encodeRows(original)) : undefined;
  return {
    get original() {
      if (originalBytes === undefined) {
        assert(chunkRows !== undefined);
        // The full original matrix is optional for file callers. Strip each
        // chunk's outer array head and write one canonical head for all rows.
        const chunks = encodeChunks(original, chunkRows);
        const payloads = chunks.map((chunk, i) => {
          const count = Math.min(chunkRows, original.length - i * chunkRows);
          return chunk.subarray(arrayHeader(count).length);
        });
        originalBytes = Buffer.concat([arrayHeader(original.length), ...payloads]);
      }
      return originalBytes;
    },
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
