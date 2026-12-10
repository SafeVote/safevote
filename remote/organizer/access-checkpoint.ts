// A separate, operator-held copy for the supervised rehearsal. Restoring both
// private databases together can still roll back revocations.
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { statement } from "../sqlite.ts";
import { pollValues, type PollBinding } from "./approval-store.ts";

type Role = "registrar" | "operator";
export interface AccessCheckpoint {
  initialize(poll: PollBinding): void;
  revoked(poll: PollBinding, role: Role): boolean;
  revoke(poll: PollBinding, role: Role): void;
  close(): void;
}

const application = 0x53564143; // SVAC
type Flags = { registrar_revoked: number; operator_revoked: number };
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
          operator_revoked INTEGER NOT NULL DEFAULT 0 CHECK(operator_revoked IN (0,1))
        ) STRICT;
        PRAGMA application_id=${application};
        PRAGMA user_version=1;
        COMMIT;
      `);
    } else if (
      statement<{ application_id: number }>(db, "PRAGMA application_id").get()?.application_id !==
        application ||
      statement<{ user_version: number }>(db, "PRAGMA user_version").get()?.user_version !== 1 ||
      !db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='access_checkpoint'")
        .get()
    )
      throw Error("wrong-access-checkpoint");

    // Each update checks the complete row in the same statement as the write.
    const valid = `slot=1 AND (SELECT count(*) FROM access_checkpoint)=1
      AND registrar_revoked IN (0,1) AND operator_revoked IN (0,1)`;
    const exact = `${valid} AND id=? AND registrar=? AND definition=? AND roll=? AND code=?
      AND issuer=? AND operator=? AND body=? AND credential=?`;
    const flags = "registrar_revoked, operator_revoked";
    const read = statement<Flags>(db, `SELECT ${flags} FROM access_checkpoint WHERE ${exact}`);
    function revokeRole(role: Role) {
      return statement<Flags>(
        db,
        `UPDATE access_checkpoint SET ${role}_revoked=1 WHERE ${exact} RETURNING ${flags}`,
      );
    }
    const revoke = { registrar: revokeRole("registrar"), operator: revokeRole("operator") };
    let pinned: Values | undefined;
    if (!create) {
      type Stored = Omit<PollBinding, "scope"> & PollBinding["scope"];
      const row = statement<Stored>(db, `SELECT * FROM access_checkpoint WHERE ${valid}`).get();
      if (!row) throw Error("access-checkpoint-mismatch");
      try {
        pinned = pollValues({ ...row, scope: row });
      } catch {
        throw Error("access-checkpoint-mismatch");
      }
      if (!read.get(...pinned)) throw Error("access-checkpoint-mismatch");
    }
    function access(poll: PollBinding, role: Role, write: boolean): boolean {
      if (role !== "registrar" && role !== "operator") throw Error("invalid-access-checkpoint");
      if (!pinned || !isDeepStrictEqual(pinned, values(poll)))
        throw Error("access-checkpoint-mismatch");
      const row = (write ? revoke[role] : read).get(...pinned);
      if (!row) throw Error("access-checkpoint-mismatch");
      return (role === "registrar" ? row.registrar_revoked : row.operator_revoked) === 1;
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
      revoked(poll, role) {
        return access(poll, role, false);
      },
      revoke(poll, role) {
        access(poll, role, true);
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
