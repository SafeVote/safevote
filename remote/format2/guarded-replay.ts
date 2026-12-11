// Stopped supervised polls only. No recorder, writable custody handle or
// signing callback is available to finish a missing step or repair a copy.
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  checkClosePrimary,
  closeStages,
  emptyClosePrimary,
  type ClosePair,
} from "./close-custody.ts";
import { finalize, type Journal } from "./finalize.ts";
import type { CloseBinding } from "./persistence.ts";
import { readRetainedSnapshot } from "./prefix.ts";
import { verifyPrimary, type PrimaryRows } from "./primary-snapshot.ts";
import type { Head, Pins } from "./recording.ts";
import { checkWinnerHistory, guardFreeze } from "./reservation-custody.ts";
import { frozenLedgerRow } from "./sqlite-close-custody.ts";
import { frozenReservationRow } from "./sqlite-custody.ts";
import { stoppedSQLite } from "./stopped-sqlite.ts";

export interface ReplayRow extends ClosePair {
  stage: string;
}
export interface ReplayPrimary {
  rows: PrimaryRows;
  journal: ReplayRow[];
  id: string;
  reservationId: string;
  historyDigest: string;
}

function disabled(): never {
  throw Error("replay-read-only");
}

/** Reconstruct every request and revalidate every response, including both
 * checkpoint signatures. Empty stages never fall through to signing. */
export async function replayJournal(
  pins: Pins,
  frozen: Head & { history: Buffer },
  rows: ReplayRow[],
): Promise<Buffer> {
  const entries = new Map(rows.map((row) => [row.stage, row]));
  if (entries.size !== rows.length || entries.size > closeStages.length)
    throw Error("journal-corrupt");
  if (entries.size < closeStages.length) throw Error("journal-incomplete");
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
  const result = await finalize(
    pins,
    frozen,
    { voting: disabled, canvass: disabled, count: disabled, witness: disabled },
    journal,
    "rehearsal",
  );
  return result.tally;
}

function privateCopy(path: string) {
  const file = stoppedSQLite(path, "invalid-custody");
  const info = lstatSync(file.file);
  if (info.nlink !== 1 || info.mode & 0o077) throw Error("invalid-custody");
  return file;
}

function checkAuthority(
  close: string,
  reservation: string,
  binding: CloseBinding,
  writer: string,
  primary: ReplayPrimary,
) {
  const db = new DatabaseSync(close, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
    db.prepare("ATTACH DATABASE ? AS reservation").run(reservation);
    db.exec("BEGIN");
    const { state: custody } = frozenReservationRow(db, binding);
    const { state: ledger } = frozenLedgerRow(db, binding);
    guardFreeze(custody, binding.pins, writer, binding.head, "frozen");
    checkWinnerHistory(custody, binding.historyDigest);
    if (custody.retired.length || custody.serial !== 2 * (primary.rows.slots.length + 1))
      throw Error("custody-mismatch");
    const stages = emptyClosePrimary();
    for (const stage of closeStages) {
      const row = primary.journal.find((entry) => entry.stage === stage);
      if (!row || !ledger[stage]?.acknowledged) throw Error("journal-incomplete");
      stages[stage] = row;
    }
    checkClosePrimary(ledger, custody, stages);
  } finally {
    db.close();
  }
}

/** Both primary adapters pass detached rows from a single read-only snapshot. */
export async function replayCompleted(
  pins: Pins,
  retainedPath: string,
  writer: string,
  primary: ReplayPrimary,
): Promise<Buffer> {
  const { rows, journal, id, reservationId, historyDigest } = primary;
  if (!rows.frozen) throw Error("not-frozen");
  if (journal.length !== closeStages.length) throw Error("journal-incomplete");
  const retained = stoppedSQLite(retainedPath, "invalid-prefix");
  const directory = dirname(retained.file);
  const reservation = privateCopy(join(directory, "reservation.sqlite"));
  const close = privateCopy(join(directory, "close.sqlite"));
  const saved = await readRetainedSnapshot(retained.file, pins, rows.first.history);
  const frozen = await verifyPrimary(pins, rows.first.history, rows);
  if (
    !saved.frozen ||
    frozen.pending ||
    frozen.high !== saved.high ||
    frozen.size !== saved.size ||
    frozen.root !== saved.root ||
    !frozen.history.equals(saved.history) ||
    !/^[0-9a-f]{64}$/.test(id) ||
    !/^[0-9a-f]{64}$/.test(reservationId) ||
    historyDigest !== createHash("sha256").update(frozen.history).digest("hex")
  )
    throw Error("custody-mismatch");
  const head = { size: frozen.size, root: frozen.root };
  checkAuthority(
    close.uri,
    reservation.uri,
    { id, reservationId, historyDigest, pins, head },
    writer,
    primary,
  );
  const tally = await replayJournal(pins, frozen, journal);
  for (const file of [retained, reservation, close]) file.check();
  return tally;
}
