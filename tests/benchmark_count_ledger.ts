// Opt in with node tests/benchmark_count_ledger.ts. Time SQLite close-ledger
// transactions with a fixed in-memory reservation authority. All inputs are
// dummy bytes. This excludes native verification, signing and primary writes.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeStages } from "../remote/format2/close-custody.ts";
import { frame } from "../remote/format2/recording.ts";
import { advanceCustody, initialCustody } from "../remote/format2/reservation-custody.ts";
import { openSqliteCloseCustody as open } from "../remote/format2/sqlite-close-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const start = initialCustody(pins, "sv_writer", head);
const intent = advanceCustody(start, { kind: "begin-freeze", head });
const frozen = advanceCustody(intent, { kind: "acknowledge-freeze", head });
const authority = { id: "04".repeat(32), snapshot: () => frozen };
const pairBytes = 20 * 1024;
const cutoffMs = 60_000;

function timed<T>(operation: () => T) {
  const before = performance.now();
  const value = operation();
  return { value, ms: Number((performance.now() - before).toFixed(3)) };
}

function measure(path: string, count: number) {
  const pairs = Array.from({ length: count }, (_, i) =>
    Buffer.concat([frame(Buffer.alloc(128, i)), frame(Buffer.alloc(pairBytes - 128 - 8, i))]),
  );
  const batch = Buffer.concat(pairs);
  assert.equal(batch.length, count * pairBytes);
  const statements = Buffer.concat(pairs.map((_, i) => frame(Buffer.of(i))));
  const request = Buffer.concat([
    frame(Buffer.of(1)),
    frame(Buffer.from("counts")),
    frame(statements),
  ]);
  let ledger = open(path, pins, authority, true);
  try {
    let state = ledger.snapshot();
    for (const stage of closeStages) {
      if (stage === "counts") break;
      const pair = { stage, request: Buffer.of(1), response: Buffer.of(1) };
      for (const kind of ["begin", "retain", "acknowledge"] as const)
        state = ledger.change(state, { kind, ...pair });
    }
    state = ledger.change(state, { kind: "begin", stage: "counts", request });
    assert.equal(state.serial, 16);
    const id = ledger.id;
    const appendStart = performance.now();
    for (const [index, response] of pairs.entries()) {
      state = ledger.change(state, { kind: "append", stage: "counts", index, request, response });
      if (performance.now() - appendStart > cutoffMs && index + 1 < count) {
        assert.deepEqual(ledger.snapshot().countPrefix, pairs.slice(0, index + 1));
        return { count, stoppedAfter: index + 1, cutoffMs };
      }
    }
    const appendMs = Number((performance.now() - appendStart).toFixed(3));
    const snapshot = timed(() => ledger.snapshot());
    assert.equal(snapshot.value.serial, 16);
    assert.deepEqual(snapshot.value.countPrefix, pairs);
    ledger.close();
    const prefixFileBytes = statSync(path).size;
    const reopen = timed(() => open(path, pins, authority));
    ledger = reopen.value;
    assert.equal(ledger.id, id);
    assert.deepEqual(ledger.snapshot(), snapshot.value);

    // Retaining the batch removes individual rows in the same transaction.
    // This is logical compaction. SQLite may keep freed pages in the file.
    const compact = timed(() =>
      ledger.change(state, {
        kind: "retain",
        stage: "counts",
        request,
        response: batch,
      }),
    );
    assert.equal(compact.value.serial, 17);
    assert.deepEqual(compact.value.countPrefix, []);
    assert.deepEqual(compact.value.counts?.response, batch);
    ledger.close();
    const compactedFileBytes = statSync(path).size;
    const reopened = timed(() => open(path, pins, authority));
    ledger = reopened.value;
    assert.equal(ledger.id, id);
    assert.deepEqual(ledger.snapshot(), compact.value);
    return {
      count,
      batchBytes: batch.length,
      prefixFileBytes,
      compactedFileBytes,
      appendMs,
      meanAppendMs: Number((appendMs / count).toFixed(3)),
      snapshotMs: snapshot.ms,
      reopenPrefixMs: reopen.ms,
      compactMs: compact.ms,
      reopenCompactedMs: reopened.ms,
    };
  } finally {
    ledger.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-count-ledger-"));
try {
  const results = [];
  for (const count of [1, 28, 100, 256]) {
    const result = measure(join(dir, count + ".sqlite"), count);
    results.push(result);
    if ("stoppedAfter" in result) break;
  }
  console.log(JSON.stringify({ scope: "sqlite-close-ledger-only", pairBytes, results }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
