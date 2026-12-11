import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { statement } from "../sqlite.ts";
import { closeStages } from "./close-custody.ts";
import { replayCompleted, type ReplayPrimary } from "./guarded-replay.ts";
import type { Pins } from "./recording.ts";
import { inspectPrimary } from "./sqlite-snapshot.ts";
import { stoppedSQLite } from "./stopped-sqlite.ts";

/** Bound the stopped rows and check the guarded freeze and binding before
 * the caller inspects any journal or slot bytes in the same transaction. */
export function inspectGuardedPrimary(
  db: DatabaseSync,
  pins: Pins,
): Omit<ReplayPrimary, "journal"> {
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN");
  if (db.prepare("PRAGMA user_version").get()?.["user_version"] !== 2)
    throw Error("custody-unsupported");
  const rows = inspectPrimary(db, pins);
  if (!rows.frozen) throw Error("not-frozen");
  if (rows.stages.length > closeStages.length) throw Error("journal-corrupt");
  const binding = statement<Pick<ReplayPrimary, "id" | "reservationId" | "historyDigest">>(
    db,
    `SELECT b.ledger_id AS id,b.reservation_id AS reservationId,b.history_digest AS historyDigest
    FROM close_binding b JOIN election e USING(id)
    WHERE b.id=1 AND (SELECT count(*) FROM close_binding)=1 AND b.reservation_id=e.custody_id
      AND b.definition=e.definition AND b.code=e.code AND b.size=? AND b.root=?
      AND length(CAST(b.ledger_id AS BLOB))=64 AND length(CAST(b.reservation_id AS BLOB))=64
      AND length(CAST(b.history_digest AS BLOB))=64`,
  ).get(rows.frozen.size, rows.frozen.root);
  if (!binding) throw Error("custody-mismatch");
  return { rows, ...binding };
}

function snapshot(db: DatabaseSync, pins: Pins): ReplayPrimary {
  const primary = inspectGuardedPrimary(db, pins);
  // inspectPrimary bounded every blob in this transaction. Preserve insertion
  // order as the live recorder does, including the two distinct witness rows.
  const journal = statement<{ stage: string; request: Uint8Array; response: Uint8Array }>(
    db,
    "SELECT stage,request,response FROM journal ORDER BY rowid LIMIT 8",
  )
    .all()
    .map(({ stage, request, response }, index) => {
      if (stage !== closeStages[index]) throw Error("journal-corrupt");
      return { stage, request: Buffer.from(request), response: Buffer.from(response) };
    });
  return { ...primary, journal };
}

export async function replaySqlitePoll(pins: Pins, retainedPath: string): Promise<Buffer> {
  const trusted = { ...pins };
  const file = stoppedSQLite(join(dirname(retainedPath), "test.sqlite"));
  const db = new DatabaseSync(file.uri, { readOnly: true });
  let primary: ReplayPrimary;
  try {
    primary = snapshot(db, trusted);
  } finally {
    db.close();
  }
  const tally = await replayCompleted(trusted, retainedPath, "supervisor", primary);
  file.check();
  return tally;
}
