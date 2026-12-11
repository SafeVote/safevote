// Disposable two-stage rehearsal only. The controller authenticates the
// supplied frozen history and checks custody separately under the writer lock.
// This database is independent of both custody files and the intake store.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";
import {
  freezeRequestLimit,
  votingRequestLimit,
  votingResponseLimit,
  type ClosePair,
  type ClosePrimary,
  type CloseStage,
} from "./close-custody.ts";
import type { ClosePrimaryStore } from "./close-dispatch.ts";
import type { Head, Pins } from "./recording.ts";

export interface SQLiteClosePrimary extends ClosePrimaryStore {
  close(): void;
}
const application = 0x53564350; // SVCP
const schema = `
  CREATE TABLE primary_binding (
    id INTEGER PRIMARY KEY CHECK(id=1), ledger_id TEXT NOT NULL, reservation_id TEXT NOT NULL,
    definition TEXT NOT NULL, code TEXT NOT NULL, size INTEGER NOT NULL, root TEXT NOT NULL,
    history_digest TEXT NOT NULL
  ) STRICT;
  CREATE TABLE close_primary (
    stage TEXT PRIMARY KEY CHECK(stage IN ('freeze','voting')),
    request BLOB NOT NULL, response BLOB NOT NULL, checksum TEXT NOT NULL
  ) STRICT;
  PRAGMA application_id=${application};
  PRAGMA user_version=1`;

function valid(ok: boolean): asserts ok {
  if (!ok) throw Error("invalid-custody");
}
function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}
function digest(value: unknown) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
function validate(stage: CloseStage, pair: ClosePair) {
  valid(stage === "freeze" || stage === "voting");
  valid(!!pair && Buffer.isBuffer(pair.request) && Buffer.isBuffer(pair.response));
  const { request, response } = pair;
  valid(
    request.length > 0 &&
      request.length <= (stage === "freeze" ? freezeRequestLimit : votingRequestLimit),
  );
  valid(
    stage === "freeze"
      ? response.length === 1 && response[0] === 1
      : response.length > 0 && response.length <= votingResponseLimit,
  );
}

interface Row {
  stage: CloseStage;
  request: Uint8Array;
  response: Uint8Array;
  checksum: string;
}

/** Explicit exclusive provisioning. Reopening requires the same independently
 * supplied ledger IDs, pins, head and exact frozen history digest. */
export function openSqliteClosePrimary(
  path: string,
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  ledger: { readonly id: string; readonly reservationId: string },
  create = false,
): SQLiteClosePrimary {
  valid(!!path && path !== ":memory:" && !/^file:/i.test(path) && typeof create === "boolean");
  valid(!!pins && !!frozen && !!ledger);
  const { id, reservationId } = ledger;
  const trusted = Object.freeze({ definition: pins.definition, election: pins.election });
  const head = Object.freeze({ size: frozen.size, root: frozen.root });
  valid([id, reservationId, trusted.definition, trusted.election, head.root].every(digest));
  valid(Number.isSafeInteger(head.size) && head.size >= 1 && head.size <= 256);
  const history = frozen.history;
  valid(history instanceof Uint8Array && history.length > 0 && history.length <= 16 * 1024 * 1024);
  const historyDigest = createHash("sha256").update(history).digest("hex");
  const binding = [
    id,
    reservationId,
    trusted.definition,
    trusted.election,
    head.size,
    head.root,
    historyDigest,
  ];
  function checksum(stage: CloseStage, pair: ClosePair) {
    return createHash("sha256")
      .update("SVCP1\0")
      .update(JSON.stringify([binding, stage, pair.request.length, pair.response.length]))
      .update(pair.request)
      .update(pair.response)
      .digest("hex");
  }

  const url = pathToFileURL(path);
  const filename = fileURLToPath(url);
  const flags = constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = openSync(
    filename,
    create ? flags | constants.O_CREAT | constants.O_EXCL : flags,
    0o600,
  );
  let identity;
  try {
    identity = fstatSync(fd, { bigint: true });
  } finally {
    closeSync(fd);
  }
  const { dev, ino } = identity;
  function checkFile() {
    const info = lstatSync(filename, { bigint: true });
    valid(
      info.isFile() &&
        info.dev === dev &&
        info.ino === ino &&
        info.nlink === 1n &&
        !(info.mode & 0o077n),
    );
    match(ledger.id === id && ledger.reservationId === reservationId);
  }
  checkFile();
  const db = new DatabaseSync(url.href + "?mode=rw");
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (create) {
      db.exec("BEGIN IMMEDIATE;" + schema);
      db.prepare("INSERT INTO primary_binding VALUES(1,?,?,?,?,?,?,?)").run(...binding);
      checkFile();
      db.exec("COMMIT");
    }
    const app = statement<{ application_id: number }>(db, "PRAGMA application_id");
    const version = statement<{ user_version: number }>(db, "PRAGMA user_version");
    function checkVersion() {
      valid(app.get()?.application_id === application && version.get()?.user_version === 1);
    }
    checkVersion();
    const bound = db.prepare(`SELECT 1 FROM primary_binding WHERE id=1
      AND (SELECT count(*) FROM primary_binding)=1
      AND (ledger_id,reservation_id,definition,code,size,root,history_digest) IS (?,?,?,?,?,?,?)`);
    const count = statement<{ n: number }>(db, "SELECT count(*) AS n FROM close_primary");
    // Reject unknown stages and overlong fields before transferring any
    // blobs to JS. Compare the count so a filtered row can never disappear.
    const rows = statement<Row>(
      db,
      `SELECT stage,request,response,checksum FROM close_primary
      WHERE length(CAST(checksum AS BLOB))=64 AND (
        (stage='freeze' AND length(request) BETWEEN 1 AND ${freezeRequestLimit} AND length(response)=1)
        OR (stage='voting' AND length(request) BETWEEN 1 AND ${votingRequestLimit}
            AND length(response) BETWEEN 1 AND ${votingResponseLimit}))`,
    );
    const write = db.prepare("INSERT INTO close_primary VALUES(?,?,?,?)");
    function read() {
      checkFile();
      checkVersion();
      match(!!bound.get(...binding));
      const n = count.get()?.n;
      valid(n !== undefined && n <= 2);
      const found = rows.all();
      valid(found.length === n);
      const current: ClosePrimary = { freeze: null, voting: null };
      const hashes: Record<CloseStage, string | null> = { freeze: null, voting: null };
      for (const { stage, request, response, checksum: stored } of found) {
        valid(request instanceof Uint8Array && response instanceof Uint8Array);
        const pair = { request: Buffer.from(request), response: Buffer.from(response) };
        validate(stage, pair);
        valid(!current[stage] && checksum(stage, pair) === stored);
        current[stage] = pair;
        hashes[stage] = stored;
      }
      valid(!current.voting || !!current.freeze);
      return { current, hashes };
    }
    db.exec("BEGIN IMMEDIATE");
    let seen = read().hashes;
    db.exec("COMMIT");
    return Object.freeze<SQLiteClosePrimary>({
      id,
      reservationId,
      pins: trusted,
      head,
      historyDigest,
      async atomic(work) {
        if (!db.isOpen) throw Error("custody-closed");
        valid(!db.isTransaction);
        checkFile();
        db.exec("BEGIN IMMEDIATE");
        let active = true;
        try {
          const { current, hashes } = read();
          for (const stage of ["freeze", "voting"] as const)
            match(!seen[stage] || seen[stage] === hashes[stage]);
          let writing = false;
          let inserted = false;
          const result = work(current, (stage, pair) => {
            valid(active && db.isTransaction);
            validate(stage, pair);
            match(!inserted && !hashes[stage] && (stage === "freeze" || !!hashes.freeze));
            const hash = checksum(stage, pair);
            writing = true;
            valid(write.run(stage, pair.request, pair.response, hash).changes === 1);
            hashes[stage] = hash;
            inserted = true;
            writing = false;
          });
          active = false;
          // A swallowed SQLite failure or an asynchronous callback must not
          // commit the partial effects of a write or outlive this lock.
          valid(!writing);
          if (result instanceof Promise) {
            void result.catch(() => {});
            throw Error("invalid-custody");
          }
          valid(
            !result ||
              (typeof result !== "object" && typeof result !== "function") ||
              !("then" in result) ||
              typeof result.then !== "function",
          );
          if (inserted) {
            const after = read().hashes;
            valid(after.freeze === hashes.freeze && after.voting === hashes.voting);
          } else checkFile();
          db.exec("COMMIT");
          seen = hashes;
          return result;
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK");
          throw error;
        } finally {
          active = false;
        }
      },
      close() {
        if (db.isOpen) {
          valid(!db.isTransaction);
          db.close();
        }
      },
    });
  } catch (error) {
    db.close();
    throw error;
  }
}
