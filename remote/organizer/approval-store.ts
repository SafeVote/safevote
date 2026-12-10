// Private registrar state. One stable election ID binds one account reference
// and one enrollment scope. The caller authenticates both before approval.
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { EnrollmentScope } from "../format2/enrollment-proof.ts";
import { statement } from "../sqlite.ts";

export interface ApprovalStore {
  /** Pin a proposal once. An exact retry preserves any prior approval. */
  stage(id: string, reference: string, scope: EnrollmentScope): void;
  /** Return false only for a matching proposal still awaiting approval. */
  approved(id: string, reference: string, scope: EnrollmentScope): boolean;
  /** Approve an exact staged proposal. Repeating the same approval is safe. */
  approve(id: string, reference: string, scope: EnrollmentScope): void;
  close(): void;
}

function binding(id: string, reference: string, scope: EnrollmentScope): string[] {
  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
    typeof reference !== "string" ||
    !/^[a-zA-Z0-9_-]{43}$/.test(reference) ||
    Buffer.from(reference, "base64url").toString("base64url") !== reference ||
    !scope ||
    typeof scope !== "object"
  )
    throw Error("invalid-approval");
  const { definition, roll, code } = scope;
  for (const pin of [definition, roll, code])
    if (typeof pin !== "string" || !/^[a-f0-9]{64}$/.test(pin)) throw Error("invalid-approval");
  return [id, reference, definition, roll, code];
}

const application = 0x53564150; // SVAP
function initialize(db: DatabaseSync): void {
  db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
  db.exec("BEGIN IMMEDIATE");
  try {
    const app = statement<{ application_id: number }>(db, "PRAGMA application_id").get()
      ?.application_id;
    const version = statement<{ user_version: number }>(db, "PRAGMA user_version").get()
      ?.user_version;
    if (app === 0 && version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
      db.exec(`
        CREATE TABLE approvals (
          id TEXT PRIMARY KEY,
          reference TEXT NOT NULL,
          definition TEXT NOT NULL,
          roll TEXT NOT NULL,
          code TEXT NOT NULL,
          approved INTEGER NOT NULL DEFAULT 0 CHECK(approved IN (0,1))
        ) STRICT;
        PRAGMA application_id=${application};
        PRAGMA user_version=1;
      `);
    } else if (app !== application || version !== 1) throw Error("wrong-approval-store");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Open or create a journal in a host-controlled private directory. No keys,
 * display names or ballot data enter this database. */
export function openApprovalStore(path: string): ApprovalStore {
  if (!path || path === ":memory:") throw Error("wrong-approval-store");
  closeSync(openSync(path, "a", 0o600));
  const db = new DatabaseSync(path);
  try {
    initialize(db);
    const exact = "id=? AND reference=? AND definition=? AND roll=? AND code=?";
    const insert = db.prepare(
      "INSERT INTO approvals(id,reference,definition,roll,code) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    );
    const lookup = statement<{ approved: number }>(
      db,
      "SELECT approved FROM approvals WHERE " + exact,
    );
    const approve = db.prepare("UPDATE approvals SET approved=1 WHERE " + exact);
    function status(values: string[]): boolean {
      const row = lookup.get(...values);
      if (!row || (row.approved !== 0 && row.approved !== 1)) throw Error("approval-mismatch");
      return row.approved === 1;
    }
    return {
      stage(id, reference, scope) {
        const values = binding(id, reference, scope);
        // The primary key arbitrates concurrent first writes. An existing
        // binding never changes, even if approval races this read-back.
        if (!insert.run(...values).changes) status(values);
      },
      approved(id, reference, scope) {
        return status(binding(id, reference, scope));
      },
      approve(id, reference, scope) {
        if (approve.run(...binding(id, reference, scope)).changes !== 1)
          throw Error("approval-mismatch");
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
