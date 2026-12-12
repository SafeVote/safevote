// Signed mix rows for the two-of-three ceremony: attachment-only vectors and an honest shuffle chain.
import assert from "node:assert/strict";
import type { Row } from "../engine/shuffle.ts";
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

type StageInput = {
  code: Uint8Array;
  unit: Uint8Array;
  index: number;
  mixer: number;
  input: Uint8Array;
  chunks: Uint8Array[];
  proof: Uint8Array;
};
function signedStage(
  { code, unit, index, mixer, input, chunks, proof }: StageInput,
  signer: ReturnType<typeof fixtureKey>,
  projectedIndex = index,
  damaged = false,
) {
  const outputDigests = chunks.map((chunk) => sha256(chunk));
  const fields = [unit, BigInt(index), BigInt(mixer), input, outputDigests, proof];
  const statement = message("id", [code, "mix-row", 1n, fields]);
  const id = sha256(statement);
  const signature = Buffer.from(
    signer.sign(statement, Buffer.from("sv2/mldsa65-p384/mix-row")).sig,
  );
  if (damaged) signature[0] = signature.readUInt8(0) ^ 1;
  const body = bytes([...fields, signature]);
  const entry = bytes([
    "mix-row",
    1n,
    1n,
    id,
    sha256(body),
    [unit, BigInt(projectedIndex), BigInt(mixer)],
  ]);
  return { id, attachment: [entry, body, ...chunks] };
}

function firstInput(
  code: Uint8Array,
  unit: Uint8Array,
  trackers: readonly Uint8Array[] = [5, 6, 7].map((i) => Buffer.alloc(32, i)),
) {
  return sha256(message("mix-input", [code, unit, trackers]));
}

export function mixRowVectors(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
  selection: "all" | "valid-chain" = "all",
): Uint8Array[] {
  const unit = Buffer.alloc(32, 3);
  const initial = firstInput(code, unit);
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
    return signedStage(
      { code, unit, index, mixer, input, chunks, proof: Uint8Array.of(0xf0, index) },
      item(signers, variant === "wrong-key" ? 1 : mixer - 1),
      variant === "wrong-public" ? index + 1 : index,
      variant === "damaged-signature",
    );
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

export async function signedShuffleChain(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
  canvassRoot: Uint8Array,
  selected?: { unit: Uint8Array; trackers: Uint8Array[]; rows: Row<bigint>[] },
): Promise<{
  original: Uint8Array;
  stages: Uint8Array[];
  finalRows: Row<bigint>[];
  finalId: Uint8Array;
  substituteProof(): Uint8Array[];
  repeatMixer(): Promise<{ stages: Uint8Array[]; finalId: Uint8Array }>;
}> {
  const { encodeRows, shuffleInputs, shuffleVector } =
    await import("./shuffle-transcript-vector.ts");
  const key = pow(G, polynomial(0n)),
    unit = selected?.unit ?? Buffer.alloc(32, 3);
  const original = selected?.rows ?? shuffleInputs(key);
  async function prove(
    index: number,
    mixer: number,
    input: Uint8Array,
    rows: readonly Row<bigint>[],
  ) {
    const { outputs, proofBytes } = await shuffleVector(
      { code, canvassRoot, unit, stage: BigInt(index), mixer: BigInt(mixer), input },
      key,
      rows,
      [code, BigInt(index), input],
    );
    const encoded = encodeRows(outputs);
    const chunks = [encoded.slice(0, 1), encoded.slice(1)]
      .filter((chunk) => chunk.length > 0)
      .map(bytes);
    const stage = { code, unit, index, mixer, input, chunks, proof: proofBytes };
    const signed = signedStage(stage, item(signers, mixer - 1));
    return { outputs, stage, signed };
  }
  const first = await prove(0, 1, firstInput(code, unit, selected?.trackers), original);
  const last = await prove(1, 2, first.signed.id, first.outputs);
  return {
    original: bytes(encodeRows(original)),
    stages: [...first.signed.attachment, ...last.signed.attachment],
    finalRows: last.outputs,
    finalId: last.signed.id,
    substituteProof: () =>
      signedStage({ ...last.stage, proof: first.stage.proof }, item(signers, 1)).attachment,
    async repeatMixer() {
      // Preserve the permutation and ciphertexts while binding the proof to mixer one.
      const other = await prove(1, 1, first.signed.id, first.outputs);
      assert.deepEqual(other.outputs, last.outputs);
      return {
        stages: [...first.signed.attachment, ...other.signed.attachment],
        finalId: other.signed.id,
      };
    },
  };
}

export async function shuffleChainVectors(
  code: Uint8Array,
  signers: ReturnType<typeof fixtureKey>[],
  polynomial: (i: bigint) => bigint,
): Promise<Uint8Array[]> {
  const chain = await signedShuffleChain(code, signers, polynomial, Buffer.alloc(32, 2));
  return [chain.original, ...chain.stages, ...chain.substituteProof()];
}
