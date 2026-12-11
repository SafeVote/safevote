// A separate Node process owns each deterministic WebCrypto replacement.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeProof, mixStage, pedersen, verifyMix, type Row } from "../engine/shuffle.ts";
import { integers } from "../engine/shuffle/integers.ts";
import { rngFor } from "./fuzz/prng.ts";

const context = new TextEncoder().encode("SafeVote test shuffle known answer 1");
async function transcript(seed: number) {
  const random = rngFor(seed, "shuffle-prover");
  Object.defineProperty(crypto, "getRandomValues", {
    value: (bytes: Uint8Array) => {
      bytes.set(random.bytes(bytes.length));
      return bytes;
    },
  });
  const key = integers.exp(integers.g, 7n);
  const inputs: Row<bigint>[] = [1n, 2n, 3n].map((i) =>
    [1n, 2n].map((j) => {
      const nonce = 10n * i + j;
      return [
        integers.exp(integers.g, nonce),
        integers.mul(integers.exp(key, nonce), integers.exp(integers.g, i + j)),
      ] as const;
    }),
  );
  const mix = {
    group: integers,
    key,
    context,
    commitment: await pedersen(integers, context, inputs.length),
  };
  const stage = await mixStage(mix, 1, inputs);
  assert.deepEqual(await verifyMix(mix, inputs, [stage]), { ok: true });
  // Fixed 3-by-2 rows in row-major order, followed by the engine's wire proof.
  return Buffer.concat([
    ...stage.rows.flatMap((row) =>
      row.flatMap(([a, b]) => [integers.encode(a), integers.encode(b)]),
    ),
    encodeProof(mix, stage.proof),
  ]);
}

const child = (seed: number) =>
  execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--seed-case", String(seed)]);

if (process.argv[2] === "--seed-case") {
  process.stdout.write(await transcript(Number(process.argv[3])));
} else {
  const expected = readFileSync(new URL("./shuffle/seeded-stage.bin", import.meta.url));
  assert.deepEqual(child(54891), expected);
  assert.deepEqual(child(54891), expected);
  assert.notDeepEqual(child(54892), expected);
  console.log(
    "Two isolated runs reproduce the known shuffle bytes; changing the seed changes the transcript.",
  );
}
