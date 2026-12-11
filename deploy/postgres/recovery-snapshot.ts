// Inspect a stopped synthetic primary under its original tenant login.
// No writer locks, clock observations, signing, or retention catch-up.
import type { Pool, PoolClient } from "pg";
import {
  verifyPrimary,
  type PendingCopy,
  type PrimaryRows,
} from "../../remote/format2/primary-snapshot.ts";
import type { PrimarySnapshot } from "../../remote/format2/recovery-snapshot.ts";
import type { Head, Pins } from "../../remote/format2/recording.ts";
import { checkWindow } from "./format2.ts";

const scope = "tenant=session_user AND definition=$1 AND code=$2";

/** The caller holds a read-only repeatable-read transaction. */
export async function inspectPrimary(client: PoolClient, pins: Pins): Promise<PrimaryRows> {
  const args = [pins.definition, pins.election];
  const election = (
    await client.query<Record<string, unknown>>(
      `SELECT opens,closes,high FROM sv_format2.election WHERE ${scope}`,
      args,
    )
  ).rows[0];
  if (!election) throw Error("wrong-election");
  const first = (
    await client.query<PrimaryRows["first"] & { histories: number }>(
      `SELECT size,root,history,count(*) OVER ()::integer AS histories FROM sv_format2.history
       WHERE ${scope} ORDER BY size LIMIT 1`,
      args,
    )
  ).rows[0];
  if (!first) throw Error("writer-retired");
  const latest = (
    await client.query<PrimaryRows["latest"]>(
      `SELECT size,root,history FROM sv_format2.history WHERE ${scope}
       ORDER BY size DESC LIMIT 1`,
      args,
    )
  ).rows[0];
  if (!latest) throw Error("damaged-history");
  const frozen = (
    await client.query<Head>(`SELECT size,root FROM sv_format2.frozen WHERE ${scope}`, args)
  ).rows[0];
  const slots = (
    await client.query<PrimaryRows["slots"][number]>(
      `SELECT position,note IS NULL AS pending FROM sv_format2.slots
       WHERE ${scope} ORDER BY position LIMIT 256`,
      args,
    )
  ).rows;
  const journal = await client.query<{ stage: string }>(
    `SELECT stage FROM sv_format2.journal WHERE ${scope} LIMIT 8`,
    args,
  );
  return {
    first,
    latest,
    histories: first.histories,
    frozen,
    slots,
    stages: journal.rows.map((row) => row.stage),
    high: (window) => checkWindow(election, window),
  };
}

export async function readOnlySnapshot<T>(
  pool: Pool,
  read: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
    const snapshot = await read(client);
    await client.query("COMMIT");
    return snapshot;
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

export async function readPrimary(
  pool: Pool,
  pins: Pins,
  opening: Buffer,
  capture?: (copy: PendingCopy) => void,
): Promise<PrimarySnapshot> {
  if (!Buffer.isBuffer(opening) || !opening.length || opening.length > 16 * 1024 * 1024)
    throw Error("wrong-opening");
  const trusted = { definition: pins.definition, election: pins.election };
  const initial = Buffer.from(opening);
  return verifyPrimary(
    trusted,
    initial,
    await readOnlySnapshot(pool, async (client) => {
      const rows = await inspectPrimary(client, trusted);
      if (capture) {
        const args = [trusted.definition, trusted.election];
        const election = (
          await client.query<{ id: string; writer: string }>(
            `SELECT custody AS id,tenant AS writer FROM sv_format2.election WHERE ${scope}`,
            args,
          )
        ).rows[0];
        if (!election) throw Error("custody-mismatch");
        const slot = (
          await client.query<NonNullable<PendingCopy["slot"]>>(
            `SELECT position,payload,credential FROM sv_format2.slots
           WHERE ${scope} AND note IS NULL LIMIT 1`,
            args,
          )
        ).rows[0];
        capture({ ...election, openingSize: rows.first.size, slot });
      }
      return rows;
    }),
  );
}
