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

export interface PollBinding {
  id: string;
  scope: EnrollmentScope;
  issuer: string;
  registrar: string;
  operator: string;
  body: Uint8Array;
  credential: Uint8Array;
}
type Role = "registrar" | "operator";
export interface PollDirectory {
  bindPoll(b: PollBinding): void;
  active(b: PollBinding, role: Role): boolean;
  revoke(b: PollBinding, role: Role): void;
}

function validReference(reference: string): boolean {
  return (
    typeof reference === "string" &&
    /^[a-zA-Z0-9_-]{43}$/.test(reference) &&
    Buffer.from(reference, "base64url").toString("base64url") === reference
  );
}

type ApprovalValues = [
  id: string,
  registrar: string,
  definition: string,
  roll: string,
  code: string,
];
function binding(id: string, reference: string, scope: EnrollmentScope): ApprovalValues {
  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
    !validReference(reference) ||
    !scope ||
    typeof scope !== "object"
  )
    throw Error("invalid-approval");
  const { definition, roll, code } = scope;
  for (const pin of [definition, roll, code])
    if (typeof pin !== "string" || !/^[a-f0-9]{64}$/.test(pin)) throw Error("invalid-approval");
  return [id, reference, definition, roll, code];
}

// Both private stores compare the complete immutable assignment in this order.
export function pollValues(
  b: PollBinding,
): [...ApprovalValues, issuer: string, operator: string, body: Buffer, credential: Buffer] {
  if (!b) throw Error("invalid-approval");
  const { id, scope, issuer, registrar, operator, body, credential } = b;
  const approved = binding(id, registrar, scope);
  const source = typeof issuer === "string" && URL.parse(issuer);
  if (
    !source ||
    source.origin !== issuer ||
    (source.protocol !== "https:" &&
      !(source.protocol === "http:" && source.hostname === "localhost")) ||
    !validReference(operator) ||
    registrar === operator
  )
    throw Error("invalid-approval");
  for (const bytes of [body, credential])
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 1048576)
      throw Error("invalid-approval");
  return [...approved, issuer, operator, Buffer.from(body), Buffer.from(credential)];
}

function transaction<T>(db: DatabaseSync, write: boolean, action: () => T): T {
  db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const application = 0x53564150; // SVAP
function initialize(db: DatabaseSync, create: boolean): void {
  db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
  transaction(db, true, () => {
    const app = statement<{ application_id: number }>(db, "PRAGMA application_id").get()
      ?.application_id;
    const version = statement<{ user_version: number }>(db, "PRAGMA user_version").get()
      ?.user_version;
    if (
      create &&
      app === 0 &&
      version === 0 &&
      !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()
    ) {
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
      `);
    } else if (app !== application || (version !== 2 && !(create && version === 1)))
      throw Error("wrong-approval-store");
    // Upgrade an approval-only journal once. Never replace missing poll state
    // in a journal that already records assignments and revocations.
    if (version !== 2) {
      db.exec(`
        ALTER TABLE approvals ADD COLUMN poll_bound INTEGER NOT NULL DEFAULT 0 CHECK(poll_bound IN (0,1));
        CREATE TABLE poll_bindings (
          id TEXT PRIMARY KEY REFERENCES approvals(id),
          registrar TEXT NOT NULL, definition TEXT NOT NULL, roll TEXT NOT NULL, code TEXT NOT NULL,
          issuer TEXT NOT NULL, operator TEXT NOT NULL CHECK(operator <> registrar),
          body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 1048576),
          credential BLOB NOT NULL CHECK(length(credential) BETWEEN 1 AND 1048576),
          registrar_revoked INTEGER NOT NULL DEFAULT 0 CHECK(registrar_revoked IN (0,1)),
          operator_revoked INTEGER NOT NULL DEFAULT 0 CHECK(operator_revoked IN (0,1))
        ) STRICT;
        PRAGMA user_version=2;
      `);
    }
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    if (!table.get("approvals") || !table.get("poll_bindings")) throw Error("wrong-approval-store");
  });
}

/** The host owns the private directory. Reopening with create=false requires
 * an existing poll journal. No secret keys or ballots enter this database. */
export function openApprovalStore(
  path: string,
  create: boolean = true,
): ApprovalStore & PollDirectory {
  if (!path || path === ":memory:") throw Error("wrong-approval-store");
  closeSync(openSync(path, create ? "a" : "r+", 0o600));
  const db = new DatabaseSync(path);
  try {
    initialize(db, create);
    const exact = "id=? AND reference=? AND definition=? AND roll=? AND code=?";
    const insert = db.prepare(
      "INSERT INTO approvals(id,reference,definition,roll,code) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    );
    const lookup = statement<{ approved: number; poll_bound: number }>(
      db,
      "SELECT approved,poll_bound FROM approvals WHERE " + exact,
    );
    const approve = db.prepare("UPDATE approvals SET approved=1 WHERE " + exact);
    function status(values: string[]): boolean {
      const row = lookup.get(...values);
      if (!row || (row.approved !== 0 && row.approved !== 1)) throw Error("approval-mismatch");
      return row.approved === 1;
    }
    const markBound = db.prepare(
      "UPDATE approvals SET poll_bound=1 WHERE approved=1 AND poll_bound=0 AND " + exact,
    );
    const addPoll = db.prepare(`
      INSERT INTO poll_bindings(id,registrar,definition,roll,code,issuer,operator,body,credential)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
    const poll = statement<{ registrar_revoked: number; operator_revoked: number }>(
      db,
      `SELECT registrar_revoked,operator_revoked FROM poll_bindings
       WHERE id=? AND registrar=? AND definition=? AND roll=? AND code=?
         AND issuer=? AND operator=? AND body=? AND credential=?`,
    );
    const revoke = {
      registrar: db.prepare("UPDATE poll_bindings SET registrar_revoked=1 WHERE id=?"),
      operator: db.prepare("UPDATE poll_bindings SET operator_revoked=1 WHERE id=?"),
    };
    function access(b: PollBinding, action: "bind" | "active" | "revoke", role?: Role): boolean {
      if (!b || (action !== "bind" && role !== "registrar" && role !== "operator"))
        throw Error("invalid-approval");
      const values = pollValues(b);
      const approved = values.slice(0, 5);
      return transaction(db, action !== "active", () => {
        const row = lookup.get(...approved);
        if (row?.approved !== 1) throw Error("approval-mismatch");
        // The marker and first binding commit together. A missing binding
        // after that commit must never turn a retry into a new grant.
        if (action === "bind" && row.poll_bound === 0) {
          if (markBound.run(...approved).changes !== 1 || addPoll.run(...values).changes !== 1)
            throw Error("approval-mismatch");
        } else if (row.poll_bound !== 1) throw Error("approval-mismatch");
        const flags = poll.get(...values);
        if (
          !flags ||
          ![0, 1].includes(flags.registrar_revoked) ||
          ![0, 1].includes(flags.operator_revoked)
        )
          throw Error("approval-mismatch");
        if (!role) return true;
        if (action === "revoke" && revoke[role].run(values[0]).changes !== 1)
          throw Error("approval-mismatch");
        return (role === "registrar" ? flags.registrar_revoked : flags.operator_revoked) === 0;
      });
    }
    return {
      bindPoll(b) {
        access(b, "bind");
      },
      active(b, role) {
        return access(b, "active", role);
      },
      revoke(b, role) {
        access(b, "revoke", role);
      },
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
