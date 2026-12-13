// Independent synthetic ciphertexts, rerandomization and full integer TW proof.
// These seeds give the fixture prover's rotation at each supported row count.
import { bigEndian } from "./sig/harness.ts";
import { G, P, pow } from "./reference/group.ts";
import { encodeRows, shuffleVector } from "./shuffle-transcript-vector.ts";
import type { Row } from "../engine/shuffle.ts";

const bytes = (value: number) => Buffer.alloc(32, value);
const key = pow(G, 7n);
const ctx = {
  code: bytes(1),
  canvassRoot: bytes(2),
  unit: bytes(3),
  stage: 0n,
  mixer: 1n,
  input: bytes(4),
};
for (const [count, seed] of [
  [1, 1],
  [2, 5],
  [3, 3],
] as const) {
  const rows: Row<bigint>[] = Array.from({ length: count }, (_, i) =>
    [0, 1].map((j) => {
      const r = BigInt(3 * i + j + 1);
      return [pow(G, r), (pow(key, r) * pow(G, BigInt(i % 2 === j))) % P] as const;
    }),
  );
  const { outputs, proofBytes } = await shuffleVector(ctx, key, rows, [
    bytes(seed),
    ctx.code,
    ctx.canvassRoot,
    ctx.unit,
    ctx.stage,
    ctx.mixer,
    ctx.input,
    bigEndian(key, 512),
  ]);
  console.log(Buffer.concat(encodeRows(outputs).flat(2)).toString("base64"));
  console.log(Buffer.from(proofBytes).toString("base64"));
}
