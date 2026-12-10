// A separate, append-only copy of witnessed public SVA1 histories. The caller
// keeps the pins and supplies independent custody. Replacing every copy with
// an older valid chain cannot be detected by a freshly started process.
import { closeSync, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { statement } from "../sqlite.ts";
import { verifyAdmissionPrefix, verifyHead, type Head, type Pins } from "./recording.ts";

type Prefix = Head & { history: Buffer };
export interface PrefixStore {
  read(): Promise<Prefix>;
  retain(history: Buffer): Promise<Head>;
  close(): void;
}

const limit = 16 * 1024 * 1024;
const application = 0x53565046; // SVPF
function copy(bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > limit)
    throw Error("limits.exceeded");
  return Buffer.from(bytes);
}
function same(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}

export function openPrefix(path: string, pins: Pins, opening?: Buffer): Promise<PrefixStore> {
  return connect(path, pins, opening, false);
}

// Post-close recovery needs no write permission on either copy.
export async function readPrefix(path: string, pins: Pins): Promise<Prefix> {
  const store = await connect(path, pins, undefined, true);
  try {
    return await store.read();
  } finally {
    store.close();
  }
}

async function connect(
  path: string,
  pins: Pins,
  opening: Buffer | undefined,
  readOnly: boolean,
): Promise<PrefixStore> {
  if (!path || path === ":memory:" || /^file:/i.test(path)) throw Error("invalid-prefix");
  const trusted = { definition: pins.definition, election: pins.election };
  const initial = opening === undefined ? undefined : copy(opening);
  const first = initial && (await verifyHead(trusted, initial));
  const fd = openSync(path, initial ? "wx" : readOnly ? "r" : "r+", 0o600);
  let identity;
  try {
    identity = fstatSync(fd);
  } finally {
    closeSync(fd);
  }
  const { dev, ino } = identity;
  function checkFile() {
    const file = lstatSync(path);
    if (!file.isFile() || file.dev !== dev || file.ino !== ino || file.mode & 0o077)
      throw Error("invalid-prefix");
  }
  checkFile();
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (initial && first) {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE prefix (
          size INTEGER PRIMARY KEY CHECK(size BETWEEN 1 AND 256),
          root TEXT NOT NULL CHECK(length(CAST(root AS BLOB))=64),
          history BLOB NOT NULL CHECK(length(history) BETWEEN 1 AND ${limit}),
          previous INTEGER NOT NULL UNIQUE CHECK(previous >= 0 AND previous < size),
          definition TEXT NOT NULL, code TEXT NOT NULL
        ) STRICT;
        PRAGMA application_id=${application}`);
    } else if (
      statement<{ application_id: number }>(db, "PRAGMA application_id").get()?.application_id !==
      application
    )
      throw Error("invalid-prefix");

    const insert = db.prepare(
      "INSERT INTO prefix(size,root,history,previous,definition,code) VALUES(?,?,?,?,?,?)",
    );
    const write = (head: Head, history: Buffer, previous: number) =>
      insert.run(head.size, head.root, history, previous, trusted.definition, trusted.election);
    if (initial && first) {
      write(first, initial, 0);
      db.exec("COMMIT");
    }

    const matches = db.prepare(
      `SELECT 1 FROM prefix WHERE size=(SELECT max(size) FROM prefix)
        AND size=? AND root=? AND history=? AND definition=? AND code=?`,
    );
    const version = statement<{ data_version: number }>(db, "PRAGMA data_version");
    const next = statement<Head & { history: Uint8Array; previous: number; valid: number }>(
      db,
      `SELECT size,root,history,previous,
        definition=? AND code=? AND length(CAST(root AS BLOB))=64 AS valid
        FROM prefix WHERE size>? ORDER BY size LIMIT 1`,
    );
    function revision() {
      if (!db.isOpen) throw Error("prefix-closed");
      checkFile();
      const value = version.get()?.data_version;
      if (value === undefined) throw Error("invalid-prefix");
      return value;
    }
    // data_version changes on other connections' commits. Verify every link
    // on reopen or external change, one bounded row at a time, with no SQLite
    // transaction held while Lean runs. The last observed tip must survive.
    let cached: Prefix | undefined;
    let verifiedVersion: number | undefined;
    async function tip(): Promise<Prefix> {
      for (;;) {
        const start = revision();
        const known = cached;
        if (known && verifiedVersion === start) return known;
        let prior: Prefix | undefined;
        let found = !known;
        for (;;) {
          const row = next.get(
            trusted.definition,
            trusted.election,
            prior?.size ?? Number.MIN_SAFE_INTEGER,
          );
          if (!row) break;
          if (
            row.valid !== 1 ||
            row.previous !== (prior?.size ?? 0) ||
            row.size < 1 ||
            row.size > 256 ||
            !(row.history instanceof Uint8Array) ||
            !row.history.length ||
            row.history.length > limit
          )
            throw Error("invalid-prefix");
          const history = Buffer.from(row.history);
          const checked = await (
            prior
              ? verifyAdmissionPrefix(trusted, prior.history, history)
              : verifyHead(trusted, history)
          ).catch(() => {
            throw Error("invalid-prefix");
          });
          if (!same(checked, row)) throw Error("invalid-prefix");
          if (known && same(known, row) && known.history.equals(history)) found = true;
          prior = { size: row.size, root: row.root, history };
          if (!db.isOpen) throw Error("prefix-closed");
        }
        if (start !== revision() || cached !== known) continue;
        if (!found || !prior) throw Error("invalid-prefix");
        verifiedVersion = start;
        cached = prior;
        return prior;
      }
    }
    await tip();

    return {
      async read() {
        const { size, root, history } = await tip();
        return { size, root, history: Buffer.from(history) };
      },
      async retain(bytes) {
        const history = copy(bytes);
        for (;;) {
          const before = await tip();
          if (history.equals(before.history)) return { size: before.size, root: before.root };
          const { size, root, prior } = await verifyAdmissionPrefix(
            trusted,
            before.history,
            history,
          ).catch((error: unknown) => {
            if (error instanceof Error && error.message === "log.consistency")
              throw Error("stale-prefix");
            throw error;
          });
          if (!same(prior, before)) throw Error("invalid-prefix");
          if (size <= before.size) throw Error("stale-prefix");
          if (!db.isOpen) throw Error("prefix-closed");
          db.exec("BEGIN IMMEDIATE");
          try {
            if (revision() !== verifiedVersion || cached !== before) {
              db.exec("ROLLBACK");
              continue;
            }
            if (
              !matches.get(
                before.size,
                before.root,
                before.history,
                trusted.definition,
                trusted.election,
              )
            )
              throw Error("invalid-prefix");
            write({ size, root }, history, before.size);
            db.exec("COMMIT");
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
          cached = { size, root, history };
          return { size, root };
        }
      },
      close() {
        if (db.isOpen) db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
