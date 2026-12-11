// Synthetic polls only. Read one consistent snapshot, then release the
// connection before invoking Lean. The caller retains ownership of the pool.
import type { Pool, PoolClient } from "pg";
import {
  replayCompleted,
  type ReplayRow,
  type ReplayPrimary,
} from "../../remote/format2/guarded-replay.ts";
import { inspectPrimary, readOnlySnapshot } from "./recovery-snapshot.ts";
import type { Pins } from "../../remote/format2/recording.ts";

export async function inspectGuardedPrimary(
  client: PoolClient,
  pins: Pins,
  writer: string,
): Promise<Omit<ReplayPrimary, "journal">> {
  const args = [pins.definition, pins.election];
  const rows = await inspectPrimary(client, pins);
  if (!rows.frozen) throw Error("not-frozen");
  const binding = (
    await client.query<{ id: string; reservationId: string; historyDigest: string }>(
      `SELECT f.close_id AS id,e.custody AS "reservationId",f.history_digest AS "historyDigest"
         FROM sv_format2.election e JOIN sv_format2.frozen f USING (tenant,definition,code)
         WHERE tenant=session_user AND definition=$1 AND code=$2
           AND current_user=session_user AND session_user::text=$3`,
      [...args, writer],
    )
  ).rows[0];
  if (!binding) throw Error("custody-mismatch");

  return { rows, ...binding };
}

/** Only the original tenant login can supply a supervised poll's primary. */
export async function replayGuardedPoll(
  pool: Pool,
  pins: Pins,
  retainedPath: string,
  writer: string,
): Promise<Buffer> {
  const trusted = { ...pins };
  const args = [trusted.definition, trusted.election];
  const primary = await readOnlySnapshot(pool, async (client) => {
    const snapshot = await inspectGuardedPrimary(client, trusted, writer);
    const journal = (
      await client.query<ReplayRow>(
        `SELECT stage,request,response FROM sv_format2.journal
         WHERE tenant=session_user AND definition=$1 AND code=$2 LIMIT 8`,
        args,
      )
    ).rows;
    return { ...snapshot, journal };
  });
  return replayCompleted(trusted, retainedPath, writer, primary);
}
