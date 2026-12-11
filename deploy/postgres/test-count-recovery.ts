// Run only in deploy/test-postgres.sh's disposable cluster. The independent
// close ledger holds individual signatures. A primary counts response must
// contain both contests in one row, including immediately after a restart.
import assert from "node:assert/strict";
import { countRecovery, writers, type JournalRow } from "../../tests/count-recovery.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { checkWriterGrants } from "./poll-config.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

function wholeBatch(rows: JournalRow[]) {
  const counts = rows.filter((row) => row.stage === "counts");
  assert(counts.length <= 1);
  const batch = counts[0]?.response;
  if (!batch) return;
  // Two pairs of nonempty, length-prefixed entry and body fields.
  let offset = 0;
  for (let i = 0; i < 4; i++) {
    const n = batch.readUInt32BE(offset);
    assert(n > 0 && offset + 4 + n <= batch.length);
    offset += 4 + n;
  }
  assert.equal(offset, batch.length);
}

const owner = connect("sv_owner");
try {
  await install(owner, ...writers);
  const client = await owner.connect();
  try {
    for (const writer of writers) await checkWriterGrants(client, writer);
  } finally {
    client.release();
  }
  await countRecovery("PostgreSQL", socket, async (_path, pins, initial, binding) => {
    const pool = connect(binding.writer);
    try {
      const raw = await openPostgresRecordingStore(pool, pins, initial, binding);
      return {
        raw,
        async rows() {
          const { rows } = await pool.query<JournalRow>(
            "SELECT stage,request,response FROM sv_format2.journal ORDER BY stage",
          );
          wholeBatch(rows);
          return rows;
        },
        close: () => pool.end(),
      };
    } catch (error) {
      await pool.end();
      throw error;
    }
  });
  const completed = await owner.query<{ tenant: string }>(
    "SELECT tenant FROM sv_format2.journal WHERE stage='counts' ORDER BY tenant",
  );
  assert.deepEqual(
    completed.rows.map((row) => row.tenant),
    writers.toSorted(),
  );
} finally {
  await owner.end();
}
