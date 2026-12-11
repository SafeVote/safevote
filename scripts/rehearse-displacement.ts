// Stopped, private rehearsal for one case and its original writer.
// No endpoint, signing key or live approval format. The two authenticated
// decisions, eligibility, consent, disputed revision, source independence,
// ruling and a nondecreasing clock are supplied by the rehearsal supervisor.
import { hash } from "node:crypto";
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { openPostgresRecordingStore } from "../deploy/postgres/format2.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import {
  proposeReissue,
  verifiedWindowHead,
  verifyAdmissionPrefix,
} from "../remote/format2/recording.ts";
import {
  checkCustody,
  sameCustody,
  type CustodyState,
} from "../remote/format2/reservation-custody.ts";
import {
  openSqliteCustody,
  readStoppedReservation,
  reserveAttached,
} from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import type { DisplacementScope, SpentCopy } from "./check-displacement.ts";

export interface ReplacementCase extends Omit<DisplacementScope, "approvalDigest"> {
  caseId: string;
  handle: string;
  revision: number;
  oldCredential: string;
  newCredential: string;
  sources: readonly [Buffer, Buffer];
  expires: number;
}

export interface Review {
  finding: string;
  registrar: string;
  reviewer: string;
}
interface Files {
  // A SQLite path or a supervised PostgreSQL writer pool. The independent
  // reservation and retained history always remain in their original files.
  primary: string | Parameters<typeof openPostgresRecordingStore>[0];
  reservation: string;
  prefix: string;
}

function requireCase(condition: unknown): asserts condition {
  if (!condition) throw Error("approval-mismatch");
}
const isDigest = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const seconds = (v: number) => Number.isSafeInteger(v) && v >= 0;

// A local comparison key only. Bind the complete witnessed source packets,
// including their signatures. The only supported generation is the original.
export function reviewedCase(c: ReplacementCase): string {
  const { pins, head, pending, sources } = c;
  requireCase(
    [
      c.caseId,
      c.handle,
      c.oldCredential,
      c.newCredential,
      c.reservationId,
      pins.definition,
      pins.election,
      head.root,
    ].every(isDigest) &&
      Number.isSafeInteger(c.revision) &&
      c.revision > 0 &&
      seconds(c.expires) &&
      head.size === pending.position &&
      sources.length === 2 &&
      sources.every((b) => Buffer.isBuffer(b) && b.length && b.length <= 16 << 20) &&
      [pending.payload, pending.credential].every(
        (b) => Buffer.isBuffer(b) && b.length && b.length <= 1 << 20,
      ),
  );
  return hash(
    "sha256",
    JSON.stringify([
      "test-displacement-1",
      c.caseId,
      pins.definition,
      pins.election,
      c.handle,
      c.revision,
      ...sources.map((b) => hash("sha256", b)),
      head.size,
      head.root,
      c.oldCredential,
      c.newCredential,
      hash("sha256", pending.payload),
      hash("sha256", pending.credential),
      c.reservationId,
      c.writer,
      0,
      c.expires,
    ]),
  );
}

function snapshot(c: ReplacementCase): ReplacementCase {
  return {
    ...c,
    pins: { ...c.pins },
    head: { ...c.head },
    pending: {
      position: c.pending.position,
      payload: Buffer.from(c.pending.payload),
      credential: Buffer.from(c.pending.credential),
    },
    sources: [Buffer.from(c.sources[0]), Buffer.from(c.sources[1])],
  };
}

// Only the attached authority file is written. The primary has its own,
// later commit. No cross-file atomicity assumption is needed.
function journal<T>(path: string, work: (db: DatabaseSync) => T): T {
  const before = lstatSync(path);
  requireCase(before.isFile() && before.nlink === 1 && !(before.mode & 0o077));
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF");
    db.prepare("ATTACH DATABASE ? AS reservation").run(pathToFileURL(path).href + "?mode=rw");
    db.exec("PRAGMA reservation.synchronous=FULL; BEGIN IMMEDIATE");
    const result = work(db);
    const after = lstatSync(path);
    requireCase(
      before.dev === after.dev &&
        before.ino === after.ino &&
        after.nlink === 1 &&
        !(after.mode & 0o077),
    );
    db.exec("COMMIT");
    return result;
  } finally {
    db.close();
  }
}

const table = `CREATE TABLE reservation.displacement(
  id INTEGER PRIMARY KEY CHECK(id=1), registrar TEXT NOT NULL, reviewer TEXT NOT NULL,
  expires INTEGER NOT NULL, approved INTEGER NOT NULL, used INTEGER, expired INTEGER NOT NULL DEFAULT 0 CHECK(expired IN (0,1)),
  CHECK(registrar=reviewer AND approved>=0 AND approved<expires),
  CHECK(used IS NULL OR (used>=approved AND used<expires AND expired=0))
) STRICT`;

// The vote service cannot infer a case from a matching pending slot.
// Only the private rehearsal consumes these externally reviewed facts.
function recorded(db: DatabaseSync, digest: string, expires: number, used: boolean) {
  requireCase(
    db
      .prepare("SELECT 1 FROM reservation.sqlite_schema WHERE type='table' AND name='displacement'")
      .get(),
  );
  requireCase(
    db
      .prepare(`SELECT 1 FROM reservation.displacement
    WHERE id=1 AND registrar=? AND reviewer=? AND expires=? AND approved>=0 AND approved<expires
    AND expired=0 AND (used IS NOT NULL)=? AND (used IS NULL OR (used>=approved AND used<expires))
    AND (SELECT count(*) FROM reservation.displacement)=1`)
      .get(digest, digest, expires, Number(used)),
  );
}

/** Supplies only the spent-case input to the separate stopped-copy check.
 * Even a spent case does not establish a matching primary or a safe handoff. */
export function readDisplacementUse(path: string, c: ReplacementCase): SpentCopy {
  const approvalDigest = reviewedCase(c);
  journal(path, (db) => {
    const state = readStoppedReservation(db, c.reservationId);
    requireCase(
      state.writer === c.writer &&
        !state.retired.length &&
        state.pending &&
        state.pending.position === c.pending.position &&
        state.pending.payload.equals(c.pending.payload) &&
        state.pending.credential.equals(c.pending.credential) &&
        state.pins.definition === c.pins.definition &&
        state.pins.election === c.pins.election &&
        state.head.size === c.head.size &&
        state.head.root === c.head.root,
    );
    recorded(db, approvalDigest, c.expires, true);
  });
  return { approvalDigest, used: true, successor: null };
}

/** Record both externally checked decisions or consume them on a later call.
 * Never sign, acknowledge, release a result, promote or repair either copy. */
export async function rehearseDisplacement(
  files: Files,
  proposal: ReplacementCase,
  action: { approve: Review } | "reserve",
  now: () => number,
): Promise<void> {
  const expected = reviewedCase(proposal);
  const c = snapshot(proposal);
  requireCase(reviewedCase(c) === expected);
  const approve = action === "reserve" ? undefined : { ...action.approve };
  if (approve)
    requireCase(
      approve.finding === "displaced" &&
        approve.registrar === expected &&
        approve.reviewer === expected,
    );
  const { writer, pins, head, pending, reservationId } = c;
  const { reservation, primary, prefix } = files;
  const authority = openSqliteCustody(reservation, pins);
  try {
    requireCase(authority.id === reservationId);
    const initial = authority.snapshot();
    checkCustody(initial, pins, writer, head, null);
    requireCase(initial.retired.length === 0);
    if (!approve) journal(reservation, (db) => recorded(db, expected, c.expires, false));
    const retained = await openPrefix(prefix, pins);
    try {
      const before = await retained.state();
      requireCase(!before.frozen && before.size === head.size && before.root === head.root);
      const { window } = await verifiedWindowHead(pins, before.history);
      if (window) requireCase(c.expires <= window.closes);
      for (const source of c.sources) await verifyAdmissionPrefix(pins, source, before.history);
      const change = await proposeReissue(
        pins,
        before.history,
        pending.payload,
        pending.credential,
      );
      requireCase(
        change.effect === "void-earlier" &&
          change.position === head.size &&
          change.root === head.root &&
          change.handle === c.handle &&
          change.oldCredential === c.oldCredential &&
          change.newCredential === c.newCredential,
      );

      // The independent case transaction takes its own time sample. It must
      // not predate either the checked retained floor or the reservation
      // sample still inside the primary transaction.
      let floor = 0;
      let sample: number | undefined;
      function recordingTime(at: number) {
        sample = Math.max(sample ?? 0, at);
        return at;
      }

      function checked(db: DatabaseSync) {
        requireCase(sameCustody(initial, readStoppedReservation(db, reservationId)));
        const at = now();
        requireCase(seconds(at) && at >= floor && (!window || at >= window.opens));
        if (window && !approve) requireCase(sample !== undefined && at >= sample);
        requireCase(typeof retained.confirmOpen === "function");
        retained.confirmOpen(before);
        return at;
      }

      let spent = false;
      const binding: CustodyBinding = {
        writer,
        authority: {
          id: reservationId,
          snapshot() {
            const current = authority.snapshot();
            requireCase(spent || sameCustody(initial, current));
            return current;
          },
          change(prior, operation): CustodyState {
            requireCase(
              !approve && !spent && operation.kind === "reserve" && sameCustody(prior, initial),
            );
            const exact = operation.reservation;
            requireCase(
              exact.position === pending.position &&
                exact.payload.equals(pending.payload) &&
                exact.credential.equals(pending.credential),
            );
            // The ordinary recorder has checked its locked head and has inserted
            // the uncommitted primary slot. Commit the independent facts first.
            const next = journal(reservation, (db) => {
              const at = checked(db);
              // An observed expiry is final, even if a manual clock is
              // subsequently restored to an earlier value.
              recorded(db, expected, c.expires, false);
              if (at >= c.expires) {
                requireCase(
                  db.prepare("UPDATE reservation.displacement SET expired=1 WHERE id=1").run()
                    .changes === 1,
                );
                return undefined;
              }
              const result = db
                .prepare(`UPDATE reservation.displacement SET used=?
              WHERE id=1 AND registrar=? AND reviewer=? AND expires=? AND approved<=? AND used IS NULL`)
                .run(at, expected, expected, c.expires, at);
              requireCase(result.changes === 1);
              const reserved = reserveAttached(db, reservationId, prior, exact);
              recorded(db, expected, c.expires, true);
              return reserved;
            });
            requireCase(next);
            spent = true;
            return next;
          },
        },
      };
      const raw =
        typeof primary === "string"
          ? await openRecordingStore(primary, pins, undefined, () => recordingTime(now()), binding)
          : await openPostgresRecordingStore(primary, pins, undefined, {
              ...binding,
              reservedAt: recordingTime,
            });
      try {
        const store = raw.withClock(async (prior, next) => {
          requireCase(typeof retained.retainClock === "function");
          await retained.retainClock(prior, next);
          floor = Math.max(floor, next);
        });
        const current = await store.state();
        requireCase(!current.frozen && current.history.equals(before.history));
        if (approve) {
          journal(reservation, (db) => {
            const at = checked(db);
            requireCase(
              !db
                .prepare("SELECT 1 FROM reservation.sqlite_schema WHERE name='displacement'")
                .get(),
            );
            requireCase(at < c.expires);
            db.exec(table);
            db.prepare("INSERT INTO reservation.displacement VALUES(1,?,?,?,?,NULL,0)").run(
              approve.registrar,
              approve.reviewer,
              c.expires,
              at,
            );
            recorded(db, expected, c.expires, false);
          });
          return;
        }
        // Use the real recorder up to its post-commit readback. Even an
        // exact pending retry must not return a second successful spend.
        const stop = Error("stop-before-signing");
        try {
          await store.reissue(head, pending.payload, pending.credential, async () => {
            throw stop;
          });
        } catch (error) {
          if (error === stop && spent) return;
          throw error;
        }
        throw Error("approval-mismatch");
      } finally {
        raw.close();
      }
    } finally {
      retained.close();
    }
  } finally {
    authority.close();
  }
}
