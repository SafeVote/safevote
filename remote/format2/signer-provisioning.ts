// Synthetic local custodian. The supervisor must authenticate this authority
// independently and protect it from rollback. Each scope fixes one role, key
// roster, frozen history, ledger, predecessors and writer generation.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { isAbsolute, normalize } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";
import {
  digest,
  privateFile,
  sameAnchor,
  type CountSignerCheckpoint,
  type SignerAnchor,
} from "./count-signer-checkpoint.ts";

export type ProvisioningUse = "provision" | "publish" | "admit";
export interface ProvisioningBinding {
  readonly role: "voting" | "canvass" | "close-witness" | "count-witness";
  readonly scopeDigest: string;
  readonly signerPath: string;
  readonly checkpointPath: string;
}
export interface ProvisioningState {
  readonly phase: "planned" | "unused" | "claimed";
  readonly custodian: string;
  readonly fenced: boolean;
  readonly anchor: SignerAnchor | null;
}
export interface ProvisioningCheckpoint extends CountSignerCheckpoint {
  publish(): void;
  admit(): void;
  close(): void;
}
export interface SignerProvisioning {
  createCheckpoint(): void;
  confirmEmpty(): void;
  openCheckpoint(create?: boolean): ProvisioningCheckpoint;
  snapshot(): ProvisioningState;
  fence(): void;
  close(): void;
}

const authoritySchema = `CREATE TABLE provisioning(
  id INTEGER PRIMARY KEY CHECK(id=1), custodian TEXT NOT NULL,
  phase TEXT NOT NULL, fenced INTEGER NOT NULL CHECK(fenced IN (0,1)),
  identity TEXT, revision INTEGER, digest TEXT, checksum TEXT NOT NULL
) STRICT`;
const checkpointSchema = `CREATE TABLE checkpoint(
  id INTEGER PRIMARY KEY CHECK(id=1), custodian TEXT NOT NULL,
  identity TEXT, revision INTEGER, digest TEXT
) STRICT`;

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("provisioning-mismatch");
}

interface Row {
  custodian: string;
  identity: string | null;
  revision: number | null;
  digest: string | null;
}
interface Decision extends Row {
  phase: ProvisioningState["phase"];
  fenced: number;
  checksum: string;
}
function anchor(row: Row): SignerAnchor | null {
  const { identity, revision, digest: value } = row;
  if (identity === null && revision === null && value === null) return null;
  match(
    digest(identity) &&
      revision !== null &&
      Number.isSafeInteger(revision) &&
      revision >= 0 &&
      revision <= 5 &&
      digest(value),
  );
  return { identity, revision, digest: value };
}
function absent(path: string) {
  match(!lstatSync(path, { throwIfNoEntry: false }));
}

const applications = { witness: 0x53565753, voting: 0x53565653, canvass: 0x53564353 };
type Family = keyof typeof applications;

// Revision order is fixed by close-signer.ts and witness-store.ts.
function operation(family: Family, revision: number) {
  if (revision === 0) return "issue";
  if (family !== "witness") {
    match(revision <= 2);
    return revision === 1 ? "grant" : "retain";
  }
  if (revision === 1) return "begin";
  return revision % 2 === 0 ? "grant" : "retain";
}

// The role store checks the full digest against this port. Also check its
// *committed* row, so a shell or a split commit can never be published.
function signer(path: string, table: Family, expected: SignerAnchor | null) {
  const st = lstatSync(path);
  match(st.isFile() && st.nlink === 1 && !(st.mode & 0o077));
  const db = new DatabaseSync(pathToFileURL(path).href + "?mode=ro", { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    const app = db.prepare("PRAGMA application_id").get()?.["application_id"];
    match(
      app === applications[table] &&
        db.prepare("PRAGMA user_version").get()?.["user_version"] === 1,
    );
    const rows = db
      .prepare(`SELECT id,revision,
      CASE WHEN length(CAST(identity AS BLOB))=64 THEN identity END AS identity
      FROM ${table} LIMIT 2`)
      .all();
    if (expected) {
      match(
        rows.length === 1 &&
          rows[0]?.["id"] === 1 &&
          rows[0]["identity"] === expected.identity &&
          rows[0]["revision"] === expected.revision,
      );
    } else match(rows.length === 0);
  } finally {
    db.close();
  }
}

// The caller checks the live writer and exact scope synchronously at every
// boundary. Provision requires no role request. Admit requires its presence.
// Only the trusted role store gets the checkpoint port. Publish after its
// successful open, then admit again at key dispatch and result release.
export function openSignerProvisioning(
  path: string,
  binding: ProvisioningBinding,
  authorize: (use: ProvisioningUse) => void,
  create = false,
): SignerProvisioning {
  const { role, scopeDigest, signerPath, checkpointPath } = binding;
  const family = role === "close-witness" || role === "count-witness" ? "witness" : role;
  match(
    role === "close-witness" || role === "count-witness" || role === "voting" || role === "canvass",
  );
  const paths = [path, signerPath, checkpointPath];
  match(
    digest(scopeDigest) &&
      typeof authorize === "function" &&
      new Set(paths).size === 3 &&
      paths.every((p) => isAbsolute(p) && normalize(p) === p),
  );
  function checksum(state: ProvisioningState) {
    const { phase, fenced, custodian, anchor: pinned } = state;
    return createHash("sha256")
      .update("SafeVote/signer-provisioning/v1\0")
      .update(
        JSON.stringify([
          role,
          scopeDigest,
          ...paths,
          phase,
          fenced,
          custodian,
          pinned?.identity,
          pinned?.revision,
          pinned?.digest,
        ]),
      )
      .digest("hex");
  }
  function check(state: ProvisioningState, use: ProvisioningUse) {
    match(!state.fenced && authorize(use) === undefined);
  }
  if (create) {
    absent(signerPath);
    absent(checkpointPath);
    match(authorize("provision") === undefined);
  }
  const { db, atomic } = privateFile(path, create, 0x53565041, authoritySchema); // SVPA
  try {
    const read = statement<Decision>(
      db,
      `SELECT * FROM provisioning WHERE id=1 AND
      (SELECT count(*) FROM provisioning)=1 AND length(CAST(custodian AS BLOB))=64 AND
      phase IN ('planned','unused','claimed') AND length(CAST(checksum AS BLOB))=64 AND
      (identity IS NULL OR length(CAST(identity AS BLOB))=64) AND
      (digest IS NULL OR length(CAST(digest AS BLOB))=64)`,
    );
    function current(): ProvisioningState {
      const row = read.get();
      match(row && digest(row.custodian) && (row.fenced === 0 || row.fenced === 1));
      const state = {
        phase: row.phase,
        custodian: row.custodian,
        fenced: row.fenced === 1,
        anchor: anchor(row),
      };
      match((state.phase === "claimed") === !!state.anchor && checksum(state) === row.checksum);
      return state;
    }
    function save(state: ProvisioningState) {
      const a = state.anchor;
      db.prepare("INSERT OR REPLACE INTO provisioning VALUES(1,?,?,?,?,?,?,?)").run(
        state.custodian,
        state.phase,
        Number(state.fenced),
        a?.identity ?? null,
        a?.revision ?? null,
        a?.digest ?? null,
        checksum(state),
      );
      match(checksum(current()) === checksum(state));
    }
    atomic(() => {
      if (!create) {
        current();
        return;
      }
      const state: ProvisioningState = {
        phase: "planned",
        custodian: randomBytes(32).toString("hex"),
        fenced: false,
        anchor: null,
      };
      absent(signerPath);
      absent(checkpointPath);
      check(state, "provision");
      save(state);
    });

    function openCheckpoint(initial = false): ProvisioningCheckpoint {
      match(typeof initial === "boolean");
      const cp = privateFile(checkpointPath, false, 0x53565043, checkpointSchema); // SVPC
      try {
        const verify = (state: ProvisioningState) => {
          const row = checkpointRow(cp.db);
          match(row.custodian === state.custodian && sameAnchor(anchor(row), state.anchor));
        };
        const start = atomic(() => {
          const state = current();
          check(state, initial ? "provision" : "publish");
          match(state.phase === (initial ? "unused" : "claimed"));
          cp.atomic(() => verify(state));
          if (initial) absent(signerPath);
          else signer(signerPath, family, state.anchor);
          return state;
        });
        let identity = start.anchor?.identity;
        let published = false;
        let granted: SignerAnchor | undefined;
        function paired() {
          const state = current();
          match(state.custodian === start.custodian && state.anchor?.identity === identity);
          cp.atomic(() => verify(state));
          return state;
        }
        function gate(use: "publish" | "admit") {
          atomic(() => {
            const state = paired();
            match(state.anchor && (use === "publish" || published));
            signer(signerPath, family, state.anchor);
            check(state, use);
          });
        }
        return {
          snapshot: () =>
            atomic(() => {
              const state = paired();
              if (!state.anchor) {
                check(state, "provision");
                absent(signerPath);
              }
              return state.anchor;
            }),
          change(prior, next) {
            const pinned = anchor({ ...next, custodian: start.custodian });
            match(pinned && pinned.revision === (prior ? prior.revision + 1 : 0));
            // The authority commits first. Losing either later commit leaves
            // disagreement, never permission to repeat even the first grant.
            const step = operation(family, pinned.revision);
            // Only the live port that won a grant may retain its verified
            // response, even when a fence now prohibits release.
            if (step === "retain") match(granted && sameAnchor(granted, prior));
            const use = prior ? "admit" : "provision";
            atomic(() => {
              const state = paired();
              match(
                sameAnchor(prior, state.anchor) &&
                  (prior
                    ? published && pinned.identity === prior.identity
                    : initial && state.phase === "unused"),
              );
              signer(signerPath, family, prior);
              if (step !== "retain") check(state, use);
              save({ ...state, phase: "claimed", anchor: pinned });
            });
            atomic(() => {
              const state = current();
              match(state.custodian === start.custodian && sameAnchor(state.anchor, pinned));
              if (step !== "retain") check(state, use);
              cp.atomic(() => {
                verify({ ...state, anchor: prior });
                cp.db
                  .prepare("UPDATE checkpoint SET identity=?,revision=?,digest=? WHERE id=1")
                  .run(pinned.identity, pinned.revision, pinned.digest);
                verify(state);
              });
            });
            identity = pinned.identity;
            granted = step === "grant" ? pinned : undefined;
          },
          publish() {
            gate("publish");
            published = true;
          },
          admit: () => gate("admit"),
          close: () => cp.db.close(),
        };
      } catch (error) {
        cp.db.close();
        throw error;
      }
    }

    return {
      createCheckpoint() {
        atomic(() => {
          const state = current();
          match(state.phase === "planned");
          check(state, "provision");
          absent(signerPath);
          const cp = privateFile(checkpointPath, true, 0x53565043, checkpointSchema);
          try {
            cp.atomic(() => {
              cp.db
                .prepare("INSERT INTO checkpoint VALUES(1,?,NULL,NULL,NULL)")
                .run(state.custodian);
            });
          } finally {
            cp.db.close();
          }
        });
      },
      confirmEmpty() {
        atomic(() => {
          const state = current();
          match(state.phase === "planned");
          check(state, "provision");
          absent(signerPath);
          const cp = privateFile(checkpointPath, false, 0x53565043, checkpointSchema);
          try {
            cp.atomic(() => {
              const row = checkpointRow(cp.db);
              match(row.custodian === state.custodian && anchor(row) === null);
            });
          } finally {
            cp.db.close();
          }
          save({ ...state, phase: "unused" });
        });
      },
      openCheckpoint,
      snapshot: () => atomic(current),
      fence() {
        atomic(() => {
          const state = current();
          if (!state.fenced) save({ ...state, fenced: true });
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

function checkpointRow(db: DatabaseSync) {
  const row = statement<Row>(
    db,
    `SELECT * FROM checkpoint WHERE id=1 AND
    (SELECT count(*) FROM checkpoint)=1 AND length(CAST(custodian AS BLOB))=64 AND
    (identity IS NULL OR length(CAST(identity AS BLOB))=64) AND
    (digest IS NULL OR length(CAST(digest AS BLOB))=64)`,
  ).get();
  match(row);
  return row;
}
