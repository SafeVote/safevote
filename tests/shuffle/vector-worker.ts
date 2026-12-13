// Independent rows can be derived in any order. The parent preserves their indices.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import type { Row } from "../../engine/shuffle.ts";
import type { Value } from "../reference/cbor.ts";
import { fieldsOf, itemsOf } from "../helpers.ts";
import { G, P, Q, pow } from "../reference/group.ts";
import { generatorAt } from "../shuffle-transcript-vector.ts";
import { fromBigEndian } from "../sig/harness.ts";

export type VectorJob =
  | { phase: "ballots"; key: bigint; rows: number }
  | { phase: "generators"; context: readonly Value[] };

export function ballotAt(rows: number, key: bigint, i: number): Row<bigint> {
  const digest = createHash("sha256").update(`safevote/${rows}-row-oracle/nonce/${i}`).digest();
  const nonce = fromBigEndian(digest) % Q;
  assert(nonce > 0n);
  return [[pow(G, nonce), (pow(key, nonce) * (i % 2 === 0 ? 1n : G)) % P]];
}

if (!isMainThread) {
  const { job, first, length } = fieldsOf(workerData);
  assert(typeof first === "number" && Number.isSafeInteger(first) && first >= 0);
  assert(typeof length === "number" && Number.isSafeInteger(length) && length >= 0);
  const request = fieldsOf(job);
  assert(parentPort);
  if (request["phase"] === "ballots") {
    const { rows, key } = request;
    assert(typeof rows === "number" && typeof key === "bigint" && first + length <= rows);
    parentPort.postMessage(
      Array.from({ length }, (_, j) => ballotAt(rows, key, first + j)),
      [],
    );
  } else {
    assert.equal(request["phase"], "generators");
    const context = itemsOf(request["context"]);
    assert(
      context.length === 5 &&
        context.every((field) => field instanceof Uint8Array || typeof field === "bigint"),
    );
    parentPort.postMessage(
      Array.from({ length }, (_, j) => generatorAt(context, first + j)),
      [],
    );
  }
}
