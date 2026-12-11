// The protected rehearsal anchors both role histories outside the journal
// and access file. The two-copy control retains its own incompatible schema.
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { statement } from "../sqlite.ts";
import { openWithdrawal } from "./access-withdrawal.ts";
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
  readonly withdrawalId?: string;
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

// A roster handoff must check a live handle, not a presented copy of an
// earlier snapshot and a public authority ID.
const opened = new WeakSet<AccessCheckpoint>();
export function accessWithdrawalId(access: AccessCheckpoint): string | undefined {
  if (!opened.has(access)) throw Error("roster.unavailable");
  return access.withdrawalId;
}

export function openAccessCheckpoint(
  path: string,
  create: boolean,
  protection?: { path: string; id?: string },
): AccessCheckpoint {
  if (!path || path === ":memory:") throw Error("wrong-access-checkpoint");
  closeSync(openSync(path, create ? "wx" : "r+", 0o600));
  const db = new DatabaseSync(path);
  const version = protection ? 3 : 2;
  let withdrawal: ReturnType<typeof openWithdrawal> | undefined;
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (create) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE access_checkpoint (
          slot INTEGER PRIMARY KEY CHECK(slot=1),
          ${protection ? "withdrawal_id TEXT NOT NULL," : ""}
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
        PRAGMA user_version=${version};
        COMMIT;
      `);
    } else if (
      statement<{ application_id: number }>(db, "PRAGMA application_id").get()?.application_id !==
        application ||
      statement<{ user_version: number }>(db, "PRAGMA user_version").get()?.user_version !==
        version ||
      !!db
        .prepare("SELECT 1 FROM pragma_table_info('access_checkpoint') WHERE name='withdrawal_id'")
        .get() !== !!protection ||
      !db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='access_checkpoint'")
        .get()
    )
      throw Error("wrong-access-checkpoint");

    if (protection) withdrawal = openWithdrawal(create, protection);
    const identity = withdrawal ? [withdrawal.id] : [];
    // Check the stored byte length as well as the decoded reference. SQLite
    // text with an embedded NUL can otherwise arrive truncated in JavaScript.
    const valid = `slot=1 AND (SELECT count(*) FROM access_checkpoint)=1
      AND registrar_revoked IN (0,1) AND operator_revoked IN (0,1)
      AND registrar_retired IN (0,1) AND operator_retired IN (0,1)
      AND (registrar_successor IS NULL OR length(CAST(registrar_successor AS BLOB))=43)
      AND (operator_successor IS NULL OR length(CAST(operator_successor AS BLOB))=43)`;
    const exact = `${valid} AND id=? AND registrar=? AND definition=? AND roll=? AND code=?
      AND issuer=? AND operator=? AND body=? AND credential=?${withdrawal ? " AND withdrawal_id=?" : ""}`;
    const read = statement<SuccessionRow>(
      db,
      `SELECT registrar_revoked, operator_revoked, registrar_successor, operator_successor,
        registrar_retired, operator_retired FROM access_checkpoint WHERE ${exact}`,
    );
    const write = db.prepare(`UPDATE access_checkpoint SET
      registrar_revoked=?, operator_revoked=?, registrar_successor=?, operator_successor=?,
      registrar_retired=?, operator_retired=? WHERE ${exact}`);
    let pinned: Values | undefined;
    function local(poll: PollBinding, expected: Values): Succession {
      const row = read.get(...expected, ...identity);
      if (!row) throw Error("access-checkpoint-mismatch");
      try {
        return readSuccession(poll, row);
      } catch {
        throw Error("access-checkpoint-mismatch");
      }
    }
    function snapshot(poll: PollBinding): Succession {
      if (!pinned || !isDeepStrictEqual(pinned, values(poll)))
        throw Error("access-checkpoint-mismatch");
      const state = local(poll, pinned);
      withdrawal?.check(pinned, state);
      return state;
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
    // Commit the independent decision before this file, then pollAccess
    // changes the journal. Interrupted writes leave a mismatch, never a repair.
    function commit(work: () => void) {
      db.exec("BEGIN IMMEDIATE");
      try {
        work();
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    function update(poll: PollBinding, action: (current: Succession) => Succession) {
      commit(() => {
        if (!pinned) throw Error("access-checkpoint-mismatch");
        const current = snapshot(poll);
        const next = action(current);
        if (next === current) return;
        if (
          write.run(...successionValues(poll, next), ...pinned, ...identity).changes !== 1 ||
          !sameSuccession(local(poll, pinned), next)
        )
          throw Error("access-checkpoint-mismatch");
        withdrawal?.save(pinned, current, next);
      });
    }
    const checkpoint: AccessCheckpoint = {
      ...(withdrawal && { withdrawalId: withdrawal.id }),
      initialize(poll) {
        if (!create || pinned) throw Error("access-checkpoint-mismatch");
        const initial = values(poll);
        commit(() => {
          const result = db
            .prepare(`INSERT INTO access_checkpoint
          (slot,id,registrar,definition,roll,code,issuer,operator,body,credential${withdrawal ? ",withdrawal_id" : ""})
          SELECT 1,?,?,?,?,?,?,?,?,?${withdrawal ? ",?" : ""} WHERE NOT EXISTS (SELECT 1 FROM access_checkpoint)`)
            .run(...initial, ...identity);
          if (result.changes !== 1) throw Error("access-checkpoint-mismatch");
          if (withdrawal) withdrawal.save(initial, null, local(poll, initial));
        });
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
        try {
          withdrawal?.close();
        } finally {
          db.close();
        }
      },
    };
    opened.add(checkpoint);
    return Object.freeze(checkpoint);
  } catch (error) {
    try {
      withdrawal?.close();
    } finally {
      db.close();
    }
    throw error;
  }
}
