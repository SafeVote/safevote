// Two signed style layouts from the actual district election. East has only
// city, while West has city and library. Each contest has two mark columns.
import assert from "node:assert/strict";
import type { Row } from "../engine/shuffle.ts";
import { item } from "./helpers.ts";
import { signedShuffleChain } from "./mix-row-vectors.ts";
import { openRowVectors } from "./open-row-vectors.ts";
import type { Value } from "./reference/cbor.ts";
import { G, P, pow } from "./reference/group.ts";
import { encodeRows } from "./shuffle-transcript-vector.ts";
import type { fixtureKey } from "./sig/composite.ts";

type Bytes = Uint8Array;
type Signed = { entry: Bytes; body: Bytes };
interface Election {
  code: Bytes;
  root: Bytes;
  minimum: 1 | 2;
  signers: ReturnType<typeof fixtureKey>[];
  polynomial: (i: bigint) => bigint;
  east: { tracker: Bytes; city: Row<bigint> };
  west: { tracker: Bytes; city: Row<bigint>; library: Row<bigint> };
  entries: Bytes[];
  stream: Bytes[];
  sums: Signed[];
  report: (kind: "ballots-row" | "count-row", fields: Value[], projection: Value[]) => Signed;
  hash: (label: string, ...args: Value[]) => Bytes;
  bytes: (value: Value) => Bytes;
  fingerprints: (stream: Bytes[]) => Value[];
  note: (entries: Bytes[]) => Bytes;
}
const pair = (r: Signed) => [r.entry, r.body];

export async function openDistrictsFixture(e: Election): Promise<Bytes[]> {
  const { east, west } = e;
  const zero: Row<bigint> = [
    [1n, 1n],
    [1n, 1n],
  ];
  const westRow = [...west.city, ...west.library],
    both = ["city", "library"];
  async function build(
    contests: string[],
    merged: boolean,
    trackers: Bytes[],
    rows: Row<bigint>[],
  ) {
    const unit = e.hash("mix-unit", e.code, "district-mix", contests, merged ? 1n : 0n);
    const chain = await signedShuffleChain(e.code, e.signers, e.polynomial, e.root, {
      unit,
      trackers,
      rows,
    });
    const openings = openRowVectors(e.code, e.signers, e.polynomial, {
      unit,
      canvassRoot: e.root,
      finalStageId: chain.finalId,
      finalRows: chain.finalRows,
    });
    const encodedRows = encodeRows(chain.finalRows);
    const ballots = chain.finalRows.map((row, i) => {
      const marks = row.map(([a, b]) => {
        const shared = pow(a, e.polynomial(0n));
        if (b === shared) return 0n;
        assert.equal(b, (shared * G) % P);
        return 1n;
      });
      const claims = contests.map((_, j) => marks.slice(2 * j, 2 * j + 2));
      return [e.hash("audit-id", e.code, unit, item(encodedRows, i)), claims, []];
    });
    const reports = [ballots.slice(0, 1), ballots.slice(1)]
      .filter((chunk) => chunk.length > 0)
      .map((chunk, i) => {
        const position = BigInt(i);
        return e.report("ballots-row", [unit, position, chunk], [unit, position]);
      });
    // Each signer supplied one attachment with the same number of chunks.
    const attachments = (fields: Bytes[]) => {
      const length = 2 + reports.length;
      assert.equal(fields.length, 2 * length);
      return [0, length].map(
        (i) => [item(fields, i), item(fields, i + 1), fields.slice(i + 2, i + length)] as const,
      );
    };
    const stages = attachments(chain.stages),
      guardians = attachments(openings);
    return {
      wire: [stages, guardians, reports.map(pair)],
      entries: [...stages, ...guardians].map((a) => a[0]).concat(reports.map((r) => r.entry)),
      stream: [...chain.stages, ...openings, ...reports.flatMap(pair)],
    };
  }
  const units =
    e.minimum === 1
      ? [
          await build(["city"], false, [east.tracker], [east.city]),
          await build(both, false, [west.tracker], [westRow]),
        ]
      : [await build(both, true, [east.tracker, west.tracker], [[...east.city, ...zero], westRow])];
  const afterSums = e.sums.flatMap(pair);
  function suffix(ordered: typeof units) {
    const stream = [...e.stream, ...afterSums, ...ordered.flatMap((u) => u.stream)];
    const counts = both.map((id) => {
      const totals = id === "city" ? [1n, 1n] : [1n, 0n];
      const r = e.report(
        "count-row",
        [id, "open", totals, [], [], e.fingerprints(stream)],
        [id, "open"],
      );
      stream.push(...pair(r));
      return r;
    });
    return [
      e.bytes(ordered.map((u) => u.wire)),
      e.bytes(counts.map(pair)),
      e.note([
        ...e.entries,
        ...e.sums.map((r) => r.entry),
        ...ordered.flatMap((u) => u.entries),
        ...counts.map((r) => r.entry),
      ]),
    ];
  }
  return [
    e.bytes(e.sums.map(pair)),
    ...suffix(units),
    ...suffix(e.minimum === 1 ? units.toReversed() : []),
  ];
}
