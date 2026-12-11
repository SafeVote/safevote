// Synthetic polls only. Read one consistent snapshot, then release the
// connection before invoking Lean. The caller retains ownership of the pool.
import type { Pool } from "pg";
import { finalize, type Journal } from "../../remote/format2/finalize.ts";
import type { Pins } from "../../remote/format2/recording.ts";

function disabled(): never {
  throw Error("replay-read-only");
}

async function snapshot(pool: Pool, pins: Pins) {
  const args = [pins.definition, pins.election];
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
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
    // A complete signed journal cannot attest an independent acknowledgement.
    // Guarded replay goes through prepareTally with all original stores.
    if (frozen.ordinary !== true) throw Error("custody-unsupported");
    if (!Buffer.isBuffer(frozen.history)) throw Error("damaged-history");
    // Bound the snapshot to the seven finalization stages plus one row
    // to detect an unexpected stage. The schema bounds each byte string.
    const journal = await client.query<{ stage: string; request: Buffer; response: Buffer }>(
      `SELECT stage,request,response FROM sv_format2.journal
       WHERE tenant=session_user AND definition=$1 AND code=$2 LIMIT 8`,
      args,
    );
    await client.query("COMMIT");
    return { frozen, rows: journal.rows };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function replayPoll(pool: Pool, pins: Pins, retained: Buffer): Promise<Buffer> {
  if (!Buffer.isBuffer(retained) || !retained.length || retained.length > 16 * 1024 * 1024)
    throw Error("invalid-retained-history");
  const history = Buffer.from(retained);
  const trusted = { definition: pins.definition, election: pins.election };
  const { frozen, rows } = await snapshot(pool, trusted);
  // A valid earlier prefix alone cannot identify the intended final record.
  // Require exactly the witnessed bytes retained before the supervised freeze.
  if (!history.equals(frozen.history)) throw Error("retained-history-mismatch");
  const entries = new Map(rows.map((row) => [row.stage, row]));
  if (entries.size !== rows.length || entries.size > 7) throw Error("journal-corrupt");
  if (entries.size < 7) throw Error("journal-incomplete");
  const journal: Journal = {
    async read(stage, request) {
      const row = entries.get(stage);
      if (!row) throw Error("journal-incomplete");
      if (!Buffer.isBuffer(row.request) || !request.equals(row.request))
        throw Error("journal-conflict");
      if (!Buffer.isBuffer(row.response)) throw Error("journal-corrupt");
      return row.response;
    },
    save: disabled,
  };
  // finalize verifies the history against both pins and the frozen size
  // and root before reconstructing and checking every journal request.
  const result = await finalize(
    trusted,
    frozen,
    { voting: disabled, canvass: disabled, count: disabled, witness: disabled },
    journal,
    "rehearsal",
  );
  return result.tally;
}
