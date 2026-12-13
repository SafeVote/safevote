// Synthetic county election. Sign both mix stages, open their actual final
// ciphertexts and report the four mark columns and single two-byte text slot.
import assert from "node:assert/strict";
import type { Row } from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import { signedMixFileChain } from "./mix-file-fixture.ts";
import { openRowVectors } from "./open-row-vectors.ts";
import type { Value } from "./reference/cbor.ts";
import { G, P, pow } from "./reference/group.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { encodeRows } from "./shuffle-transcript-vector.ts";
import type { fixtureKey } from "./sig/composite.ts";

type Bytes = Uint8Array;
interface Signed {
  entry: Bytes;
  body: Bytes;
}
interface Attachment extends Signed {
  chunks: Bytes[];
}
interface CountyStageInput {
  code: Bytes;
  canvassRoot: Bytes;
  unit: Bytes;
  rows: Row<bigint>[];
  trackers: Bytes[];
  signers: ReturnType<typeof fixtureKey>[];
  polynomial: (i: bigint) => bigint;
  signBallots: (fields: Value[], projection: Value[]) => Signed;
}
interface CountyStages {
  mixes: [Attachment & { proof: Bytes }, Attachment & { proof: Bytes }];
  openings: [Attachment, Attachment];
  reports: [Signed, Signed];
}

const kim = [1n, 0n, 0n, 0n];
const writeIn = [0n, 0n, 0n, 1n];
const paddedA = pow(G, 0x4100n);

function opened(row: Row<bigint>, secret: bigint) {
  assert.equal(row.length, 5);
  const marks = row.slice(0, 4).map(([a, b]) => {
    const mask = pow(a, secret);
    if (b === mask) return 0n;
    assert.equal(b, (mask * G) % P, "expected a binary county mark");
    return 1n;
  });
  const written = item(marks, 3) === 1n;
  assert.deepEqual(marks, written ? writeIn : kim);
  const [a, b] = item(row, 4);
  assert.equal(b, (pow(a, secret) * (written ? paddedA : 1n)) % P, "wrong write-in text");
  return { marks, written };
}

export async function countyStages(x: CountyStageInput): Promise<CountyStages> {
  const n = x.rows.length;
  assert(n === 2 || n === 65);
  assert.equal(x.trackers.length, n);
  const secret = x.polynomial(0n);
  x.rows.forEach((row, i) => assert.equal(opened(row, secret).written, i === n - 1));
  const chain = await signedMixFileChain(x.code, x.signers, x.polynomial, x.canvassRoot, {
    unit: x.unit,
    trackers: x.trackers,
    rows: x.rows,
  });
  assert.equal(chain.finalRows.length, n);
  const encoded = encodeRows(chain.finalRows);
  let names = 0;
  const claims = chain.finalRows.map((row, i): Value[] => {
    const { marks, written } = opened(row, secret);
    if (written) names++;
    const id = sha(
      Buffer.concat([Buffer.from("sv2/audit-id\0"), cbor([x.code, x.unit, item(encoded, i)])]),
    );
    return [id, [marks], written ? [[0n, 0n, ["A"]]] : []];
  });
  assert.equal(names, 1, "expected one A and all remaining votes for Kim");

  const fields = openRowVectors(x.code, x.signers, x.polynomial, {
    canvassRoot: x.canvassRoot,
    finalStageId: chain.finalId,
    unit: x.unit,
    finalRows: chain.finalRows,
  });
  // Each guardian attaches one chunk for the first row and one for the rest.
  assert.equal(fields.length, 8);
  const opening = (start: number): Attachment => ({
    entry: item(fields, start),
    body: item(fields, start + 1),
    chunks: fields.slice(start + 2, start + 4),
  });
  const report = (index: bigint, rows: Value[]) =>
    x.signBallots([x.unit, index, rows], [x.unit, index]);
  return {
    mixes: chain.files,
    openings: [opening(0), opening(4)],
    reports: [report(0n, claims.slice(0, 1)), report(1n, claims.slice(1))],
  };
}
