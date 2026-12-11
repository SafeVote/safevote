import { DatabaseSync } from "node:sqlite";
import { stoppedSQLite } from "./stopped-sqlite.ts";
import { statement } from "../sqlite.ts";
import { verifyPrimary, type PendingCopy, type PrimaryRows } from "./primary-snapshot.ts";
import type { PrimarySnapshot } from "./recovery-snapshot.ts";
import type { Head, Pins } from "./recording.ts";

export function inspectPrimary(db: DatabaseSync, pins: Pins): PrimaryRows {
  if (
    !db
      .prepare(`SELECT 1 WHERE (SELECT count(*) FROM sqlite_schema WHERE type='table'
    AND name IN ('election','history','slots','frozen','journal'))=5`)
      .get()
  )
    throw Error("invalid-primary");
  const election = statement<{ high: number | null }>(
    db,
    `
    SELECT CASE WHEN typeof(high)='integer' AND high BETWEEN 0 AND 9007199254740991
      THEN high END AS high FROM election
    WHERE id=1 AND definition=? AND code=? AND (SELECT count(*) FROM election)=1
  `,
  ).get(pins.definition, pins.election);
  if (!election) throw Error("wrong-election");
  if (election.high === null) throw Error("damaged-history");

  // Check the shape of every stored position. Only the exact opening and
  // tip are replayed. Intermediate bodies remain unverified.
  const rows = statement<{ histories: number; valid: number }>(
    db,
    `
    SELECT count(*) AS histories, min(typeof(size)='integer' AND size BETWEEN 1 AND 256
      AND typeof(root)='text' AND length(CAST(root AS BLOB))=64 AND length(root)=64
      AND root NOT GLOB '*[^0-9a-f]*'
      AND typeof(history)='blob' AND length(history) BETWEEN 1 AND 16777216) AS valid
    FROM history
  `,
  ).get();
  if (rows?.valid !== 1 || rows.histories > 256) throw Error("damaged-history");
  function endpoint(order: "ASC" | "DESC") {
    const row = statement<Head & { history: Uint8Array }>(
      db,
      `SELECT size,root,history FROM history ORDER BY size ${order} LIMIT 1`,
    ).get();
    if (!row) throw Error("damaged-history");
    return { size: row.size, root: row.root, history: Buffer.from(row.history) };
  }
  const first = endpoint("ASC");
  const latest = rows.histories === 1 ? first : endpoint("DESC");

  // Never project submissions, credentials, signatures or journal bodies.
  const slots = statement<{ position: number | null; pending: number }>(
    db,
    `
    SELECT CASE WHEN typeof(position)='integer' AND position BETWEEN 1 AND 255
      AND typeof(payload)='blob' AND length(payload) BETWEEN 1 AND 16777216
      AND typeof(credential)='blob' AND length(credential)<=1048576
      AND (length(credential)=0 OR length(payload)<=1048576)
      AND (note IS NULL OR (typeof(note)='blob' AND length(note) BETWEEN 1 AND 1048576))
      THEN position END AS position, note IS NULL AS pending
    FROM slots ORDER BY position LIMIT 256
  `,
  )
    .all()
    .map(({ position, pending }) => {
      if (position === null) throw Error("damaged-history");
      return { position, pending: pending === 1 };
    });
  const markers = statement<{ valid: number }>(
    db,
    `
    SELECT id=1 AND size=? AND root=? AS valid FROM frozen LIMIT 2
  `,
  ).all(latest.size, latest.root);
  if (markers.length > 1 || (markers.length && markers[0]?.valid !== 1))
    throw Error("damaged-history");
  const stages = statement<{ stage: string | null }>(
    db,
    `
    SELECT CASE WHEN election=1 AND typeof(stage)='text' AND length(CAST(stage AS BLOB)) BETWEEN 1 AND 32
      AND typeof(request)='blob' AND length(request) BETWEEN 1 AND 16778240
      AND typeof(response)='blob' AND length(response) BETWEEN 1 AND 16777216
      THEN stage END AS stage FROM journal ORDER BY stage LIMIT 8
  `,
  )
    .all()
    .map(({ stage }) => {
      if (stage === null) throw Error("journal-corrupt");
      return stage;
    });
  const frozen = markers.length ? { size: latest.size, root: latest.root } : undefined;
  return { first, latest, histories: rows.histories, slots, frozen, stages, high: election.high };
}

/** Inspect a cleanly stopped copy. This report cannot authorize resumption. */
export async function readPrimary(
  path: string,
  pins: Pins,
  opening: Buffer,
  capture?: (copy: PendingCopy) => void,
): Promise<PrimarySnapshot> {
  if (!Buffer.isBuffer(opening) || !opening.length || opening.length > 16777216)
    throw Error("limits.exceeded");
  const trusted = { ...pins };
  const initial = Buffer.from(opening);
  const file = stoppedSQLite(path);
  const db = new DatabaseSync(file.uri, { readOnly: true });
  let rows: PrimaryRows;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN");
    rows = inspectPrimary(db, trusted);
    if (capture) {
      const id = db
        .prepare(`SELECT custody_id FROM election WHERE id=1
        AND length(CAST(custody_id AS BLOB))=64
        AND (SELECT count(*) FROM close_binding)=1
        AND EXISTS (SELECT 1 FROM close_binding WHERE id=1
          AND (ledger_id,reservation_id,definition,code,size,root,history_digest)
          IS (NULL,NULL,NULL,NULL,NULL,NULL,NULL))`)
        .get()?.["custody_id"];
      if (typeof id !== "string" || db.prepare("PRAGMA user_version").get()?.["user_version"] !== 2)
        throw Error("custody-mismatch");
      // inspectPrimary has already bounded the private fields.
      const slot = statement<NonNullable<PendingCopy["slot"]>>(
        db,
        "SELECT position,payload,credential FROM slots WHERE note IS NULL LIMIT 1",
      ).get();
      capture({ id, writer: "supervisor", openingSize: rows.first.size, slot });
    }
    db.exec("ROLLBACK");
  } finally {
    db.close();
  }
  const snapshot = await verifyPrimary(trusted, initial, rows);
  file.check();
  return snapshot;
}
