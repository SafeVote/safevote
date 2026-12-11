// Compare a restored synthetic poll under the original tenant only. Keep one
// database snapshot across all comparisons, including intermediate witnesses.
import { Pool } from "pg";
import { checkRetainedCount } from "../../scripts/check-retained-count.ts";
import { compareCandidate } from "../../scripts/compare-stopped-recorder.ts";
import { checkReaderLogin, pollConfig } from "./poll-config.ts";
import { readOnlySnapshot } from "./recovery-snapshot.ts";
import { inspectGuardedPrimary } from "./replay.ts";

await checkRetainedCount(async (input) => {
  const config = pollConfig();
  if (config.user !== input.source) throw Error("custody-mismatch");
  const pool = new Pool({
    ...config,
    options: config.options + " -c default_transaction_read_only=on",
  });
  pool.on("error", () => {});
  try {
    return await readOnlySnapshot(pool, async (client) => {
      await checkReaderLogin(client, config.user, config.database);
      const { pins } = input.binding;
      const args = [pins.definition, pins.election];
      const where = "tenant=session_user AND definition=$1 AND code=$2";
      const primary = await inspectGuardedPrimary(client, pins, input.source);
      return compareCandidate(input, {
        ...primary,
        // Only positions and stage names are supplied to the candidate.
        // Compare the returned bytes with independent evidence locally.
        async pair(stage, request, response) {
          const { rows } = await client.query<{ request: Buffer; response: Buffer }>(
            `SELECT request,response FROM sv_format2.journal WHERE ${where}
             AND stage=$3 AND octet_length(request) BETWEEN 1 AND 16778240
             AND octet_length(response) BETWEEN 1 AND 16777216 LIMIT 1`,
            [...args, stage],
          );
          const row = rows[0];
          return !!row && request.equals(row.request) && response.equals(row.response);
        },
        async history(size, root, history) {
          const { rows } = await client.query<{ history: Buffer; root: string }>(
            `SELECT history,root FROM sv_format2.history WHERE ${where}
             AND size=$3 AND octet_length(history) BETWEEN 1 AND 16777216 LIMIT 1`,
            [...args, size],
          );
          return rows[0]?.root === root && history.equals(rows[0].history);
        },
        async slot(position) {
          const { rows } = await client.query<{
            payload: Buffer;
            credential: Buffer;
            note: Buffer;
          }>(
            `SELECT payload,credential,note FROM sv_format2.slots WHERE ${where}
             AND position=$3 AND octet_length(payload) BETWEEN 1 AND 16777216
             AND octet_length(credential)<=1048576 AND octet_length(note) BETWEEN 1 AND 1048576 LIMIT 1`,
            [...args, position],
          );
          return rows[0];
        },
      });
    });
  } finally {
    await pool.end();
  }
});
