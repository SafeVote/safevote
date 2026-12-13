// Continue the signed county rehearsal from its witnessed canvass close through its events export.
import assert from "node:assert/strict";
import type { Hash } from "node:crypto";
import type { Row } from "../engine/shuffle.ts";
import { finishCountyPacket } from "./county-envelope.ts";
import { countyStages } from "./county-stages.ts";
import { proofChunks } from "./mix-file-fixture.ts";
import type { Value } from "./reference/cbor.ts";
import type { fixtureKey } from "./sig/composite.ts";

interface SignedRow {
  entry: Uint8Array;
  body: Uint8Array;
}

export interface CountyPacketInput {
  pin: Uint8Array;
  code: Uint8Array;
  unit: Uint8Array;
  canvassRoot: Uint8Array;
  entries: Uint8Array[];
  rows: Row<bigint>[];
  chunkRows?: number;
  filesOnly?: boolean;
  trackers: Uint8Array[];
  fingerprint: Hash;
  signers: ReturnType<typeof fixtureKey>[];
  polynomial(i: bigint): bigint;
  canvass: ReturnType<typeof fixtureKey>;
  note(entries: Uint8Array[]): Uint8Array;
  groups(rows: Row<bigint>[], root: Uint8Array): Value;
  signRow(kind: "count-row" | "ballots-row", statement: Value[], projection: Value[]): SignedRow;
}

const isArray = (v: Value | undefined): v is readonly Value[] => Array.isArray(v);

function wrongKimTotal(groups: Value): Value {
  assert(isArray(groups) && groups.length === 1);
  const group = groups[0];
  assert(isArray(group) && group[1] === 65n);
  const totals = group[2];
  assert(isArray(totals));
  assert.deepEqual(totals, [64n, 0n, 0n, 1n]);
  return [group.with(2, totals.with(0, 63n))];
}

export async function writeCountyPacket(dir: string, x: CountyPacketInput): Promise<string[]> {
  const n = x.trackers.length;
  if (x.filesOnly) {
    assert((n === 65 && x.chunkRows === 16) || (n === 48_898 && x.chunkRows === 2048));
  } else {
    assert(n === 2 || n === 65);
    assert(x.chunkRows === undefined || (n === 65 && x.chunkRows === 16));
  }
  const started = performance.now();
  function progress(phase: string): void {
    if (n === 48_898)
      process.stderr.write(
        `county suffix ${phase} elapsed=${Math.round((performance.now() - started) / 1000)}s peakRSS=${process.resourceUsage().maxRSS}KiB\n`,
      );
  }
  assert(x.rows.length === n && x.entries.length === n + 9);
  const fingerprint = x.fingerprint.copy({ outputLength: 48 });
  const prints = (): Value => [["shake256-48", fingerprint.copy({ outputLength: 48 }).digest()]];
  const groups = x.groups(x.rows, x.canvassRoot);
  const sumPrints = prints();
  const signSum = (groupValues: Value) =>
    x.signRow("count-row", ["city", "sum", groupValues, sumPrints], ["city", "sum"]);
  const sum = signSum(groups);
  fingerprint.update(sum.entry).update(sum.body);
  progress("sum");
  const { mixes, openings, reports } = await countyStages({
    ...x,
    signBallots: (statement: Value[], projection: Value[]) =>
      x.signRow("ballots-row", statement, projection),
  });
  progress("stages");
  const stages = mixes.map(({ entry, body, chunks, proof }) => ({
    entry,
    body,
    chunks,
    proofs: proofChunks(proof),
  }));
  for (const stage of stages) {
    fingerprint.update(stage.entry).update(stage.body);
    for (const chunk of stage.chunks) fingerprint.update(chunk);
    for (const proof of stage.proofs) fingerprint.update(proof);
  }
  for (const opening of openings) {
    fingerprint.update(opening.entry).update(opening.body);
    for (const chunk of opening.chunks) fingerprint.update(chunk);
  }
  for (const report of reports) fingerprint.update(report.entry).update(report.body);
  const totals = [BigInt(n - 1), 0n, 0n, 1n];
  const count = x.signRow(
    "count-row",
    ["city", "open", totals, [["A", 1n]], [], prints()],
    ["city", "open"],
  );
  const files = finishCountyPacket(
    dir,
    x,
    { sum, stages, openings, ballots: reports, count },
    x.filesOnly ? "files" : x.chunkRows === undefined ? "packet" : "packet-and-files",
    !x.filesOnly && x.chunkRows === 16 ? signSum(wrongKimTotal(groups)) : undefined,
  );
  progress("export");
  return files;
}
