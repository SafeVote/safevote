// Test support for the lower-level writer-transfer and refusal cases.
// The supervised package ships only replay with the original custody files.
import type { Pool } from "pg";
import { replayJournal } from "../../remote/format2/guarded-replay.ts";
import type { Pins } from "../../remote/format2/recording.ts";
import { readOnlySnapshot } from "./recovery-snapshot.ts";

async function snapshot(pool: Pool, pins: Pins) {
  const args = [pins.definition, pins.election];
  return readOnlySnapshot(pool, async (client) => {
    // Select the latest history first. Joining before the limit could
    // silently accept a freeze pointing at an older prefix.
    const result = await client.query<{
      size: number;
      root: string;
      history: Buffer;
      ordinary: unknown;
    }>(
      `SELECT h.size,h.root,h.history,
              (e.custody='ordinary' AND f.close_id IS NULL AND f.history_digest IS NULL) AS ordinary
       FROM (
         SELECT tenant,definition,code,size,root,history FROM sv_format2.history
         WHERE tenant=session_user AND definition=$1 AND code=$2
         ORDER BY size DESC LIMIT 1
       ) h JOIN sv_format2.frozen f USING (tenant,definition,code,size,root)
           JOIN sv_format2.election e USING (tenant,definition,code)`,
      args,
    );
    const frozen = result.rows[0];
    if (!frozen) throw Error("not-frozen");
    if (frozen.ordinary !== true) throw Error("custody-unsupported");
    if (!Buffer.isBuffer(frozen.history)) throw Error("damaged-history");
    // Bound the snapshot to the seven finalization stages plus one row
    // to detect an unexpected stage. The schema bounds each byte string.
    const journal = await client.query<{ stage: string; request: Buffer; response: Buffer }>(
      `SELECT stage,request,response FROM sv_format2.journal
       WHERE tenant=session_user AND definition=$1 AND code=$2 LIMIT 8`,
      args,
    );
    return { frozen, rows: journal.rows };
  });
}

export async function replayPoll(pool: Pool, pins: Pins, retained: Buffer): Promise<Buffer> {
  if (!Buffer.isBuffer(retained) || !retained.length || retained.length > 16 * 1024 * 1024)
    throw Error("invalid-retained-history");
  const history = Buffer.from(retained);
  const trusted = { definition: pins.definition, election: pins.election };
  const { frozen, rows } = await snapshot(pool, trusted);
  // A valid earlier prefix alone cannot identify the intended final record.
  // Require exactly the witnessed bytes retained at the freeze.
  if (!history.equals(frozen.history)) throw Error("retained-history-mismatch");
  return replayJournal(trusted, frozen, rows);
}
