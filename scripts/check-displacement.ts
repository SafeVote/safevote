// Offline evidence comparison for one already spent approval. No case
// decision, new reservation, writer authorization or signing operation.
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { verifyPrimary } from "../remote/format2/primary-snapshot.ts";
import { proposeReissue, type Head, type Pins } from "../remote/format2/recording.ts";
import {
  completed,
  copyCustody,
  type CustodyState,
  type Reservation,
} from "../remote/format2/reservation-custody.ts";
import { readStoppedReservation } from "../remote/format2/sqlite-custody.ts";
import { inspectPrimary } from "../remote/format2/sqlite-snapshot.ts";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { statement } from "../remote/sqlite.ts";

// Independently supplied together, never taken from the candidate. The
// opaque digest identifies the entire privately reviewed case. Evidence,
// consent, both decisions and on-time use are external assumptions.
export interface DisplacementScope {
  approvalDigest: string;
  reservationId: string;
  writer: string;
  pins: Pins;
  head: Head;
  pending: Reservation;
}
export interface SpentCopy {
  approvalDigest: string;
  used: boolean;
  successor: string | null;
}

function match(value: unknown): asserts value {
  if (!value) throw Error("custody-mismatch");
}

function exact(expected: Reservation, row: Reservation | null) {
  return (
    row &&
    row.position === expected.position &&
    expected.payload.equals(row.payload) &&
    expected.credential.equals(row.credential)
  );
}

/** The trusted authority must confirm either the original fence or one
 * already recorded successor. Neither observation authorizes a transfer. */
export function checkDisplacement(
  scope: DisplacementScope,
  copy: SpentCopy | null,
  original: CustodyState,
  restored: Reservation | null,
): void {
  const state = copyCustody(original);
  const { writer, pins, head, pending } = scope;
  match(
    copy?.used === true &&
      /^[0-9a-f]{64}$/.test(scope.approvalDigest) &&
      copy.approvalDigest === scope.approvalDigest &&
      /^[0-9a-f]{64}$/.test(scope.reservationId) &&
      state.pins.definition === pins.definition &&
      state.pins.election === pins.election &&
      state.head.size === head.size &&
      state.head.root === head.root &&
      state.freeze === "open" &&
      !state.signer &&
      !state.winner &&
      pending.credential.length > 0 &&
      exact(pending, state.pending) &&
      exact(pending, restored),
  );
  if (state.fenced)
    match(state.writer === writer && !state.retired.length && copy.successor === null);
  else
    match(
      state.retired.length === 1 && state.retired[0] === writer && state.writer === copy.successor,
    );
}

function stopped(path: string) {
  const file = stoppedSQLite(path);
  const stat = lstatSync(file.file);
  match(stat.nlink === 1 && !(stat.mode & 0o077));
  return file;
}

/** Only compare stopped copies. The original independent reservation and
 * retained prefix must still be current. The restored primary is untrusted. */
export async function checkDisplacementFiles(
  scope: DisplacementScope,
  copy: SpentCopy | null,
  paths: { primary: string; reservation: string; prefix: string },
  opening: Buffer,
): Promise<void> {
  const primary = stopped(paths.primary);
  const reservation = stopped(paths.reservation);
  const prefix = stopped(paths.prefix);
  const db = new DatabaseSync(primary.uri, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
    db.prepare("ATTACH DATABASE ? AS reservation").run(reservation.uri);
    db.exec("BEGIN");
    const original = readStoppedReservation(db, scope.reservationId);
    const { pins, head, pending } = original;
    const rows = inspectPrimary(db, pins);
    match(
      db.prepare("PRAGMA main.user_version").get()?.["user_version"] === 2 &&
        db
          .prepare(
            `SELECT 1 FROM main.election WHERE id=1 AND custody_id=?
             AND (SELECT count(*) FROM main.close_binding)=1
             AND EXISTS (SELECT 1 FROM main.close_binding WHERE id=1
               AND (ledger_id,reservation_id,definition,code,size,root,history_digest)
               IS (NULL,NULL,NULL,NULL,NULL,NULL,NULL))`,
          )
          .get(scope.reservationId),
    );
    match(
      pending &&
        !rows.frozen &&
        !rows.stages.length &&
        rows.slots.length === completed(original) + 1 &&
        rows.slots.at(-1)?.pending,
    );
    const row = statement<{ position: number; payload: Uint8Array; credential: Uint8Array }>(
      db,
      "SELECT position,payload,credential FROM main.slots WHERE position=? AND note IS NULL",
    ).get(head.size);
    match(row);
    checkDisplacement(scope, copy, original, {
      position: row.position,
      payload: Buffer.from(row.payload),
      credential: Buffer.from(row.credential),
    });
    if (!Buffer.isBuffer(opening) || !rows.first.history.equals(opening))
      throw Error("wrong-opening");
    const saved = await verifyPrimary(pins, rows.first.history, rows);
    const same = db.prepare("SELECT 1 FROM main.history WHERE size=? AND root=? AND history=?");
    let expected = rows.first.size;
    const retained = await readRetainedSnapshot(
      prefix.file,
      pins,
      rows.first.history,
      async ({ size, root, history }) => {
        match(size === expected && same.get(size, root, history));
        expected++;
      },
    );
    match(
      saved.pending &&
        !retained.frozen &&
        saved.high === retained.high &&
        saved.size === head.size &&
        saved.root === head.root &&
        saved.history.equals(retained.history),
    );
    const proposal = await proposeReissue(pins, saved.history, pending.payload, pending.credential);
    match(
      proposal.effect === "void-earlier" &&
        proposal.position === head.size &&
        proposal.root === head.root,
    );
    for (const file of [primary, reservation, prefix]) file.check();
  } finally {
    db.close();
  }
}
