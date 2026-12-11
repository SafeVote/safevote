// Private registrar state. One stable election ID binds one account reference
// and one enrollment scope. The caller authenticates both before approval.
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { EnrollmentScope } from "../format2/enrollment-proof.ts";
import {
  rosterEvidence,
  rosterPolicy,
  type RosterGrant,
  type RosterPolicy,
} from "../format2/roster-approval.ts";
import { statement } from "../sqlite.ts";
import type { RosterSnapshot } from "./roster-recovery.ts";
import {
  advanceSuccession,
  readSuccession,
  sameSuccession,
  successionValues,
  validReference,
  type Role,
  type Succession,
  type SuccessionRow,
} from "./succession.ts";

export interface ApprovalStore {
  /** Pin a proposal once. An exact retry preserves any prior approval. */
  stage(id: string, reference: string, scope: EnrollmentScope): void;
  /** Return false only for a matching proposal still awaiting approval. */
  approved(id: string, reference: string, scope: EnrollmentScope): boolean;
  /** Approve an exact staged proposal. Repeating the same approval is safe. */
  approve(id: string, reference: string, scope: EnrollmentScope): void;
  close(): void;
}

/** This capability stays with the supervisor, outside the dashboard routes. */
interface EnrollmentJournal {
  claimEnrollment(
    id: string,
    reference: string,
    scope: EnrollmentScope,
    challenge: Uint8Array,
    grant?: RosterGrant,
    independent?: { prior: RosterSnapshot; spend(): true },
  ): true;
  /** Supervisor only. Keep the journal fixed through the independent decision. */
  checkRosterClaims(account: string, head: RosterSnapshot, confirm: () => true): true;
  checkRosterPoll(
    poll: PollBinding,
    head: RosterSnapshot,
    action: "bind" | "read" | "recover",
    confirm: () => true,
  ): void;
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
export interface PollDirectory {
  bindPoll(b: PollBinding): void;
  snapshot(b: PollBinding): Succession;
  /** Compare the entire prior state, including the other role, before changing either account. */
  change(b: PollBinding, prior: Succession, role: Role, next: string | null): void;
  active(b: PollBinding, role: Role): boolean;
  revoke(b: PollBinding, role: Role): void;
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

// Signed proposals carry all four pins from the start. A consumed one
// must still carry its exact signed statement beside the original challenge.
const rosterShape = `
  (roster_signed=0 AND roster_issuer IS NULL AND roster_reference IS NULL AND
   roster_digest IS NULL AND roster_revision IS NULL AND roster_statement IS NULL AND
   roster_signature IS NULL)
  OR (roster_signed=1 AND
    length(CAST(roster_issuer AS BLOB))=64 AND roster_issuer NOT GLOB '*[^a-f0-9]*' AND
    length(CAST(roster_reference AS BLOB))=64 AND roster_reference NOT GLOB '*[^a-f0-9]*' AND
    length(CAST(roster_digest AS BLOB))=64 AND roster_digest NOT GLOB '*[^a-f0-9]*' AND
    roster_revision BETWEEN 1 AND 9007199254740991 AND
    ((enrollment_open=1 AND challenge IS NULL AND roster_statement IS NULL AND roster_signature IS NULL)
     OR (enrollment_open=0 AND length(challenge)=32 AND length(roster_statement) BETWEEN 1 AND 1024
         AND length(roster_signature)=64)))`;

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
    } else if (
      app !== application ||
      (version !== 5 &&
        version !== 4 &&
        version !== 3 &&
        version !== 2 &&
        !(create && version === 1))
    )
      throw Error("wrong-approval-store");
    // Upgrade an approval-only journal once. Never replace missing poll state
    // in a journal that already records assignments and revocations.
    if (version === 0 || version === 1) {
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
      `);
    }
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    if (!table.get("approvals") || !table.get("poll_bindings")) throw Error("wrong-approval-store");
    // A version 2 journal already records withdrawals of the original accounts.
    // Preserve those bits on reopen, adding no successors and no retirements.
    if (version < 3) {
      db.exec(`
        ALTER TABLE poll_bindings ADD COLUMN registrar_successor TEXT;
        ALTER TABLE poll_bindings ADD COLUMN operator_successor TEXT;
        ALTER TABLE poll_bindings ADD COLUMN registrar_retired INTEGER NOT NULL DEFAULT 0 CHECK(registrar_retired IN (0,1));
        ALTER TABLE poll_bindings ADD COLUMN operator_retired INTEGER NOT NULL DEFAULT 0 CHECK(operator_retired IN (0,1));
      `);
    }
    if (version < 4) {
      // Older approvals have no record of which attempts already reached a
      // device. Keep their poll data readable but never issue a new challenge.
      db.exec(`
        ALTER TABLE approvals ADD COLUMN enrollment_open INTEGER NOT NULL DEFAULT 0 CHECK(enrollment_open IN (0,1));
        ALTER TABLE approvals ADD COLUMN challenge BLOB CHECK(challenge IS NULL OR (length(challenge)=32 AND enrollment_open=0));
        CREATE UNIQUE INDEX enrollment_challenge ON approvals(challenge) WHERE challenge IS NOT NULL;
        CREATE INDEX enrollment_code ON approvals(code);
      `);
    }
    if (version < 5) {
      // Existing journals retain their exact eligibility and spent challenges.
      // No later stage may change an ordinary proposal into a signed one.
      db.exec(`
        ALTER TABLE approvals ADD COLUMN roster_signed INTEGER NOT NULL DEFAULT 0 CHECK(roster_signed IN (0,1));
        ALTER TABLE approvals ADD COLUMN roster_issuer TEXT;
        ALTER TABLE approvals ADD COLUMN roster_reference TEXT;
        ALTER TABLE approvals ADD COLUMN roster_digest TEXT;
        ALTER TABLE approvals ADD COLUMN roster_revision INTEGER;
        ALTER TABLE approvals ADD COLUMN roster_statement BLOB;
        ALTER TABLE approvals ADD COLUMN roster_signature BLOB CHECK((${rosterShape}) IS TRUE);
        CREATE UNIQUE INDEX enrollment_roster ON approvals(roster_issuer,roster_reference,roster_revision)
          WHERE roster_signed=1 AND enrollment_open=0;
        PRAGMA user_version=5;
      `);
    }
    if (db.prepare(`SELECT 1 FROM approvals WHERE (${rosterShape}) IS NOT TRUE LIMIT 1`).get())
      throw Error("wrong-approval-store");
  });
}

/** The host owns the private directory. Reopening with create=false requires
 * an existing poll journal. No secret keys or ballots enter this database. */
export function openApprovalStore(
  path: string,
  create: boolean = true,
  requestedPolicy?: RosterPolicy,
): ApprovalStore & PollDirectory & EnrollmentJournal {
  if (!path || path === ":memory:") throw Error("wrong-approval-store");
  const policy = requestedPolicy === undefined ? undefined : rosterPolicy(requestedPolicy);
  const pins = policy
    ? [1, policy.issuer, policy.reference, policy.roster, policy.revision]
    : [0, null, null, null, null];
  closeSync(openSync(path, create ? "a" : "r+", 0o600));
  const db = new DatabaseSync(path);
  try {
    initialize(db, create);
    const exact = "id=? AND reference=? AND definition=? AND roll=? AND code=?";
    const sameRoster = `roster_signed=? AND roster_issuer IS ? AND roster_reference IS ?
      AND roster_digest IS ? AND roster_revision IS ?`;
    const insert = db.prepare(`
      INSERT INTO approvals(id,reference,definition,roll,code,enrollment_open,
        roster_signed,roster_issuer,roster_reference,roster_digest,roster_revision)
      VALUES(?,?,?,?,?,1,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
    const conflict = db.prepare(`
      SELECT 1 FROM approvals WHERE code=? AND NOT (${sameRoster}) LIMIT 1`);
    const available = db.prepare(`
      SELECT 1 FROM approvals AS staged
      WHERE ${exact} AND ${sameRoster} AND approved=1 AND poll_bound=0 AND enrollment_open=1 AND challenge IS NULL
        AND NOT EXISTS (SELECT 1 FROM approvals WHERE code=? AND (enrollment_open=0 OR poll_bound=1))
        AND NOT EXISTS (SELECT 1 FROM approvals WHERE challenge=?)
        AND NOT EXISTS (SELECT 1 FROM approvals WHERE roster_signed=1 AND enrollment_open=0
          AND roster_issuer=staged.roster_issuer AND roster_reference=staged.roster_reference
          AND roster_revision>=staged.roster_revision)
    `);
    const claim = db.prepare(`
      UPDATE approvals SET challenge=?,enrollment_open=0,roster_statement=?,roster_signature=?
      WHERE ${exact} AND ${sameRoster} AND approved=1 AND poll_bound=0 AND enrollment_open=1 AND challenge IS NULL
    `);
    // One authenticated organizer account throughout this bounded rehearsal.
    // The custodian may rotate the roster signing key. Compare each historical
    // row with its own policy, including claims under withdrawn keys.
    function checkClaims(
      account: string,
      head: RosterSnapshot,
      boundId?: string,
      recovering = false,
    ) {
      const { log, reference } = head;
      // A mixed restore can lose the marker while keeping a binding.
      const bound = db.prepare(
        "SELECT 1 FROM poll_bindings WHERE (id=? OR code=?) AND id IS NOT ? LIMIT 1",
      );
      const rows = db.prepare(`SELECT count(*) AS n FROM approvals WHERE roster_signed=1
        AND roster_reference=? AND (enrollment_open=0 OR poll_bound=1)`);
      if (
        !policy ||
        policy.reference !== reference ||
        !validReference(account) ||
        rows.get(reference)?.["n"] !== log.length ||
        (head.pollDigest !== undefined) !== (boundId !== undefined || recovering) ||
        (recovering &&
          (policy.issuer !== head.issuer ||
            policy.roster !== head.roster ||
            policy.revision !== head.revision)) ||
        head.reviews.some((stage) => bound.get(stage.id, stage.scope.code, boundId ?? null))
      )
        throw Error("roster.unavailable");
      const matches = db.prepare(`SELECT 1 FROM approvals WHERE ${exact} AND ${sameRoster}
        AND approved=1 AND poll_bound=? AND enrollment_open=0
        AND challenge=? AND roster_statement=? AND roster_signature=?`);
      for (const entry of log) {
        const p = entry.policy;
        if (
          !matches.get(
            ...binding(entry.id, account, entry.scope),
            1,
            p.issuer,
            p.reference,
            p.roster,
            p.revision,
            Number(entry.id === boundId),
            Buffer.from(entry.challenge, "hex"),
            Buffer.from(entry.statement, "hex"),
            Buffer.from(entry.signature, "hex"),
          )
        )
          throw Error("roster.unavailable");
      }
    }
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
    const poll = statement<SuccessionRow>(
      db,
      `SELECT registrar_revoked,operator_revoked,registrar_successor,operator_successor,
              registrar_retired,operator_retired FROM poll_bindings
       WHERE id=? AND registrar=? AND definition=? AND roll=? AND code=?
         AND issuer=? AND operator=? AND body=? AND credential=?
         AND registrar_revoked IN (0,1) AND operator_revoked IN (0,1)
         AND registrar_retired IN (0,1) AND operator_retired IN (0,1)
         AND (registrar_successor IS NULL OR length(CAST(registrar_successor AS BLOB))=43)
         AND (operator_successor IS NULL OR length(CAST(operator_successor AS BLOB))=43)`,
    );
    const update = db.prepare(`
      UPDATE poll_bindings SET registrar_revoked=?, operator_revoked=?,
        registrar_successor=?, operator_successor=?, registrar_retired=?, operator_retired=?
      WHERE id=?`);
    function access(
      b: PollBinding,
      action: "bind" | "read" | "recover" | ((current: Succession) => Succession),
      independent?: { head: RosterSnapshot; confirm(): true },
    ): Succession {
      const values = pollValues(b);
      const approved = values.slice(0, 5);
      return transaction(db, action !== "read" || !!independent, () => {
        const row = lookup.get(...approved);
        if (row?.approved !== 1) throw Error("approval-mismatch");
        if (independent) {
          // Recovery requires the independent binding in both cases. Compare
          // the local marker against all rows before allowing any insert.
          const bound = action === "read" || (action === "recover" && row.poll_bound === 1);
          checkClaims(
            b.registrar,
            independent.head,
            bound ? b.id : undefined,
            action === "recover",
          );
          // The custodian records binding before the local marker and row.
          const confirmed: unknown = independent.confirm();
          if (confirmed !== true) throw Error("roster.unavailable");
        }
        // The marker and first binding commit together. A missing binding
        // after that commit must never turn a retry into a new grant.
        if ((action === "bind" || action === "recover") && row.poll_bound === 0) {
          if (markBound.run(...approved).changes !== 1 || addPoll.run(...values).changes !== 1)
            throw Error("approval-mismatch");
        } else if (row.poll_bound !== 1) throw Error("approval-mismatch");
        const stored = poll.get(...values);
        if (!stored) throw Error("approval-mismatch");
        let current: Succession;
        try {
          current = readSuccession(b, stored);
        } catch {
          throw Error("approval-mismatch");
        }
        if (independent && current.serial !== 0) throw Error("roster.unavailable");
        if (independent && action === "recover") checkClaims(b.registrar, independent.head, b.id);
        if (typeof action !== "function") return current;
        // BEGIN IMMEDIATE keeps the checked approval and both roles fixed
        // between the comparison and the write, even across connections.
        const next = action(current);
        if (next !== current && update.run(...successionValues(b, next), values[0]).changes !== 1)
          throw Error("approval-mismatch");
        return next;
      });
    }
    return {
      checkRosterPoll(b, head, action, confirm) {
        access(b, action, { head, confirm });
      },
      checkRosterClaims(account, head, confirm) {
        return transaction(db, true, () => {
          checkClaims(account, head);
          const confirmed: unknown = confirm();
          if (confirmed !== true) throw Error("roster.unavailable");
          return true as const;
        });
      },
      claimEnrollment(id, reference, scope, challenge, grant, independent) {
        const values = binding(id, reference, scope);
        if (!(challenge instanceof Uint8Array) || challenge.length !== 32)
          throw Error("invalid-challenge");
        const bytes = Buffer.from(challenge);
        const [, , definition, roll, code] = values;
        // Take the writer lock before checking freshness. The revision,
        // evidence and one-use challenge commit together before dispatch.
        transaction(db, true, () => {
          if (
            (policy === undefined) !== (grant === undefined) ||
            conflict.get(code, ...pins) ||
            !available.get(...values, ...pins, code, bytes)
          )
            throw Error("enrollment-unavailable");
          const evidence =
            policy && grant !== undefined
              ? rosterEvidence(grant, policy, { definition, roll, code })
              : undefined;
          if (independent) {
            checkClaims(reference, independent.prior);
            // The custodian's commit spends the grant even on local rollback.
            const committed: unknown = independent.spend();
            if (committed !== true) throw Error("roster.unavailable");
          }
          if (
            claim.run(
              bytes,
              evidence?.statement ?? null,
              evidence?.signature ?? null,
              ...values,
              ...pins,
            ).changes !== 1
          )
            throw Error("enrollment-unavailable");
        });
        return true;
      },
      bindPoll(b) {
        access(b, "bind");
      },
      snapshot(b) {
        return access(b, "read");
      },
      change(b, prior, role, next) {
        access(b, (current) => {
          if (!prior || !sameSuccession(current, prior)) throw Error("approval-mismatch");
          return advanceSuccession(b, current, role, next);
        });
      },
      active(b, role) {
        if (role !== "registrar" && role !== "operator") throw Error("invalid-approval");
        return access(b, "read")[role] !== null;
      },
      revoke(b, role) {
        if (role !== "registrar" && role !== "operator") throw Error("invalid-approval");
        access(b, (current) =>
          current[role] === null ? current : advanceSuccession(b, current, role, null),
        );
      },
      stage(id, reference, scope) {
        const values = binding(id, reference, scope);
        // Serialize the first insert and its readback. A second ID for
        // the same election must never bypass an existing roster policy.
        transaction(db, true, () => {
          insert.run(...values, ...pins);
          status(values);
          if (conflict.get(values[4], ...pins)) throw Error("approval-mismatch");
        });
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
