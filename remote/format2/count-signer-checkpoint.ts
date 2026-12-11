// Local custody rehearsal. The checkpoint custodian must protect this file
// separately from the signer and authenticate this port to it.
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";

export function invalid(): never {
  throw Error("invalid-count-signer");
}

export function mismatch(): never {
  throw Error("count-signer-mismatch");
}

export function digest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export interface SignerAnchor {
  readonly identity: string;
  readonly revision: number;
  readonly digest: string;
}

export interface CountSignerCheckpoint {
  snapshot(): SignerAnchor | null;
  change(prior: SignerAnchor | null, next: SignerAnchor): void;
}

export function sameAnchor(a: SignerAnchor | null, b: SignerAnchor | null): boolean {
  return a === null || b === null
    ? a === b
    : a.identity === b.identity && a.revision === b.revision && a.digest === b.digest;
}

function valid(a: SignerAnchor) {
  if (
    !digest(a.identity) ||
    !digest(a.digest) ||
    !Number.isSafeInteger(a.revision) ||
    a.revision < 0
  )
    invalid();
}

interface PrivateFile {
  db: DatabaseSync;
  atomic<T>(this: void, work: () => T): T;
}

export function signerSchema(db: DatabaseSync, application: number, schema: string): () => void {
  const app = db.prepare("PRAGMA application_id");
  const version = db.prepare("PRAGMA user_version");
  const journal = db.prepare("PRAGMA journal_mode");
  const tables = db.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 2");
  function checkSchema() {
    const objects = tables.all();
    if (
      app.get()?.["application_id"] !== application ||
      version.get()?.["user_version"] !== 1 ||
      journal.get()?.["journal_mode"] !== "delete" ||
      objects.length !== 1 ||
      objects[0]?.["sql"] !== schema
    )
      invalid();
  }
  return checkSchema;
}

export function privateFile(
  path: string,
  create: boolean,
  application: number,
  schema: string,
): PrivateFile {
  if (!path || path === ":memory:" || /^file:/i.test(path) || typeof create !== "boolean")
    invalid();
  const url = pathToFileURL(path);
  const flags = constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = openSync(url, create ? flags | constants.O_CREAT | constants.O_EXCL : flags, 0o600);
  const identity = (() => {
    try {
      return fstatSync(fd, { bigint: true });
    } finally {
      closeSync(fd);
    }
  })();
  function checkFile() {
    const st = lstatSync(url, { bigint: true });
    if (
      !st.isFile() ||
      st.nlink !== 1n ||
      st.mode & 0o077n ||
      st.dev !== identity.dev ||
      st.ino !== identity.ino
    )
      mismatch();
  }
  checkFile();
  const db = new DatabaseSync(url.href + "?mode=rw");
  try {
    // Setting synchronous can itself need a read lock during another writer’s commit.
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (create) {
      db.exec(
        `BEGIN IMMEDIATE; ${schema}; PRAGMA application_id=${application}; PRAGMA user_version=1; COMMIT`,
      );
    }
    const checkSchema = signerSchema(db, application, schema);
    function atomic<T>(work: () => T): T {
      checkFile();
      db.exec("BEGIN IMMEDIATE");
      try {
        checkSchema();
        const result = work();
        checkFile();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    atomic(() => undefined);
    return { db, atomic };
  } catch (error) {
    db.close();
    throw error;
  }
}

const schema = `CREATE TABLE checkpoint(
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL,
  revision INTEGER NOT NULL, digest TEXT NOT NULL
) STRICT`;

const application = 0x53564b43; // SVKC

function checkpointReader(db: DatabaseSync) {
  const read = statement<SignerAnchor>(
    db,
    "SELECT identity,revision,digest FROM checkpoint WHERE id=1 AND length(CAST(identity AS BLOB))=64 AND length(CAST(digest AS BLOB))=64",
  );
  const rows = db.prepare("SELECT count(*) AS n FROM checkpoint");
  function current(): SignerAnchor | null {
    const n = rows.get()?.["n"];
    if (n === 0) return null;
    const row = read.get();
    if (n !== 1 || !row) invalid();
    valid(row);
    return { identity: row.identity, revision: row.revision, digest: row.digest };
  }
  return current;
}

export function readStoppedCheckpoint(db: DatabaseSync): SignerAnchor | null {
  signerSchema(db, application, schema)();
  return checkpointReader(db)();
}

export function openCountSignerCheckpoint(
  path: string,
  create = false,
): CountSignerCheckpoint & { close(): void } {
  const { db, atomic } = privateFile(path, create, application, schema);
  try {
    const current = checkpointReader(db);
    atomic(current);
    return {
      snapshot: () => atomic(current),
      change(prior, next) {
        valid(next);
        if (prior) valid(prior);
        if (
          next.revision !== (prior ? prior.revision + 1 : 0) ||
          (prior && next.identity !== prior.identity)
        )
          mismatch();
        atomic(() => {
          if (!sameAnchor(current(), prior)) mismatch();
          db.prepare("INSERT OR REPLACE INTO checkpoint VALUES(1,?,?,?)").run(
            next.identity,
            next.revision,
            next.digest,
          );
          if (!sameAnchor(current(), next)) mismatch();
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
