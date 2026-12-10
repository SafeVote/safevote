// A separate, operator-held copy for the supervised rehearsal. Restoring both
// private databases together can still roll back assignment changes.
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { statement } from "../sqlite.ts";
import { pollValues, type PollBinding } from "./approval-store.ts";
import {
  advanceSuccession,
  readSuccession,
  sameSuccession,
  successionValues,
  type Role,
  type Succession,
  type SuccessionRow,
} from "./succession.ts";

export interface AccessCheckpoint {
  initialize(poll: PollBinding): void;
  snapshot(poll: PollBinding): Succession;
  change(poll: PollBinding, prior: Succession, role: Role, next: string | null): void;
  revoked(poll: PollBinding, role: Role): boolean;
  revoke(poll: PollBinding, role: Role): void;
  close(): void;
}

const application = 0x53564143; // SVAC
type Values = ReturnType<typeof pollValues>;

function values(poll: PollBinding): Values {
  try {
    return pollValues(poll);
  } catch {
    throw Error("invalid-access-checkpoint");
  }
}

export function openAccessCheckpoint(path: string, create: boolean): AccessCheckpoint {
  if (!path || path === ":memory:") throw Error("wrong-access-checkpoint");
  closeSync(openSync(path, create ? "wx" : "r+", 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (create) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE access_checkpoint (
          slot INTEGER PRIMARY KEY CHECK(slot=1),
          id TEXT NOT NULL, registrar TEXT NOT NULL, definition TEXT NOT NULL,
          roll TEXT NOT NULL, code TEXT NOT NULL, issuer TEXT NOT NULL,
          operator TEXT NOT NULL CHECK(operator <> registrar),
          body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 1048576),
          credential BLOB NOT NULL CHECK(length(credential) BETWEEN 1 AND 1048576),
          registrar_revoked INTEGER NOT NULL DEFAULT 0 CHECK(registrar_revoked IN (0,1)),
          operator_revoked INTEGER NOT NULL DEFAULT 0 CHECK(operator_revoked IN (0,1)),
          registrar_successor TEXT, operator_successor TEXT,
          registrar_retired INTEGER NOT NULL DEFAULT 0 CHECK(registrar_retired IN (0,1)),
          operator_retired INTEGER NOT NULL DEFAULT 0 CHECK(operator_retired IN (0,1))
        ) STRICT;
        PRAGMA application_id=${application};
        PRAGMA user_version=2;
        COMMIT;
      `);
    } else if (
      statement<{ application_id: number }>(db, "PRAGMA application_id").get()?.application_id !==
        application ||
      statement<{ user_version: number }>(db, "PRAGMA user_version").get()?.user_version !== 2 ||
      !db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='access_checkpoint'")
        .get()
    )
      throw Error("wrong-access-checkpoint");

    // Check the stored byte length as well as the decoded reference. SQLite
    // text with an embedded NUL can otherwise arrive truncated in JavaScript.
    const valid = `slot=1 AND (SELECT count(*) FROM access_checkpoint)=1
      AND registrar_revoked IN (0,1) AND operator_revoked IN (0,1)
      AND registrar_retired IN (0,1) AND operator_retired IN (0,1)
      AND (registrar_successor IS NULL OR length(CAST(registrar_successor AS BLOB))=43)
      AND (operator_successor IS NULL OR length(CAST(operator_successor AS BLOB))=43)`;
    const exact = `${valid} AND id=? AND registrar=? AND definition=? AND roll=? AND code=?
      AND issuer=? AND operator=? AND body=? AND credential=?`;
    const read = statement<SuccessionRow>(
      db,
      `SELECT registrar_revoked, operator_revoked, registrar_successor, operator_successor,
        registrar_retired, operator_retired FROM access_checkpoint WHERE ${exact}`,
    );
    const write = db.prepare(`UPDATE access_checkpoint SET
      registrar_revoked=?, operator_revoked=?, registrar_successor=?, operator_successor=?,
      registrar_retired=?, operator_retired=? WHERE ${exact}`);
    let pinned: Values | undefined;
    function snapshot(poll: PollBinding): Succession {
      if (!pinned || !isDeepStrictEqual(pinned, values(poll)))
        throw Error("access-checkpoint-mismatch");
      const row = read.get(...pinned);
      if (!row) throw Error("access-checkpoint-mismatch");
      try {
        return readSuccession(poll, row);
      } catch {
        throw Error("access-checkpoint-mismatch");
      }
    }
    if (!create) {
      type Stored = Omit<PollBinding, "scope"> & PollBinding["scope"];
      const row = statement<Stored>(db, `SELECT * FROM access_checkpoint WHERE ${valid}`).get();
      if (!row) throw Error("access-checkpoint-mismatch");
      const poll = { ...row, scope: row };
      try {
        pinned = pollValues(poll);
      } catch {
        throw Error("access-checkpoint-mismatch");
      }
      snapshot(poll);
    }
    // Hold the writer lock from the full predecessor check through the update.
    function update(poll: PollBinding, action: (current: Succession) => Succession) {
      if (!pinned) throw Error("access-checkpoint-mismatch");
      db.exec("BEGIN IMMEDIATE");
      try {
        const current = snapshot(poll);
        const next = action(current);
        if (next !== current && write.run(...successionValues(poll, next), ...pinned).changes !== 1)
          throw Error("access-checkpoint-mismatch");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    return {
      initialize(poll) {
        if (!create || pinned) throw Error("access-checkpoint-mismatch");
        const initial = values(poll);
        const result = db
          .prepare(`INSERT INTO access_checkpoint
          (slot,id,registrar,definition,roll,code,issuer,operator,body,credential)
          SELECT 1,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM access_checkpoint)`)
          .run(...initial);
        if (result.changes !== 1) throw Error("access-checkpoint-mismatch");
        pinned = initial;
      },
      snapshot,
      change(poll, prior, role, next) {
        update(poll, (current) => {
          if (!sameSuccession(current, prior)) throw Error("access-checkpoint-mismatch");
          return advanceSuccession(poll, current, role, next);
        });
      },
      revoked(poll, role) {
        if (role !== "registrar" && role !== "operator") throw Error("invalid-access-checkpoint");
        return snapshot(poll)[role] === null;
      },
      revoke(poll, role) {
        if (role !== "registrar" && role !== "operator") throw Error("invalid-access-checkpoint");
        update(poll, (current) =>
          current[role] === null ? current : advanceSuccession(poll, current, role, null),
        );
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
