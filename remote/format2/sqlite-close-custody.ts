// Isolated rehearsal ledger. The controller supplies verified winners and
// exact primary readbacks. Checksums detect accidental damage, not a rollback
// of both files. No primary writes, signatures or verifier calls happen here.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";
import {
  advanceClose,
  copyClose,
  freezeRequestLimit,
  initialClose,
  sameClose,
  votingRequestLimit,
  votingResponseLimit,
  type CloseAction,
  type CloseState,
} from "./close-custody.ts";
import type { Head, Pins } from "./recording.ts";
import { guardFreeze } from "./reservation-custody.ts";
import type { SQLiteCustody } from "./sqlite-custody.ts";

export interface SQLiteCloseCustody {
  readonly id: string;
  readonly reservationId: string;
  snapshot(): CloseState;
  change(prior: CloseState, action: CloseAction): CloseState;
  close(): void;
}

const application = 0x53564343; // SVCC
const schema = `
  CREATE TABLE close_custody (
    id INTEGER PRIMARY KEY CHECK(id=1),
    authority_id TEXT NOT NULL, reservation_id TEXT NOT NULL,
    definition TEXT NOT NULL, code TEXT NOT NULL, writer TEXT NOT NULL,
    size INTEGER NOT NULL, root TEXT NOT NULL, serial INTEGER NOT NULL,
    freeze_ack INTEGER NOT NULL, voting_ack INTEGER NOT NULL,
    freeze_request BLOB, freeze_response BLOB, voting_request BLOB, voting_response BLOB,
    checksum TEXT NOT NULL
  ) STRICT;
  PRAGMA application_id=${application};
  PRAGMA user_version=1`;

interface Row extends Head {
  authority_id: string;
  reservation_id: string;
  definition: string;
  code: string;
  writer: string;
  serial: number;
  freeze_ack: number;
  voting_ack: number;
  freeze_request: Uint8Array | null;
  freeze_response: Uint8Array | null;
  voting_request: Uint8Array | null;
  voting_response: Uint8Array | null;
  checksum: string;
}

const columns =
  "definition,code,writer,size,root,serial,freeze_ack,voting_ack," +
  "freeze_request,freeze_response,voting_request,voting_response,checksum";
const params = columns
  .split(",")
  .map(() => "?")
  .join(",");
function encode(state: CloseState, id: string, reservation: string) {
  const header = [
    state.pins.definition,
    state.pins.election,
    state.writer,
    state.head.size,
    state.head.root,
    state.serial,
    Number(state.freeze?.acknowledged ?? false),
    Number(state.voting?.acknowledged ?? false),
  ];
  const bodies = [
    state.freeze?.request ?? null,
    state.freeze?.response ?? null,
    state.voting?.request ?? null,
    state.voting?.response ?? null,
  ];
  // Include the boundary of every byte string and distinguish NULL from empty.
  const hash = createHash("sha256")
    .update("SVCC1\0")
    .update(JSON.stringify([id, reservation, header, bodies.map((b) => b?.length ?? null)]));
  for (const body of bodies) if (body) hash.update(body);
  const checksum = hash.digest("hex");
  return { args: [...header, ...bodies, checksum], checksum };
}

function slot(request: Uint8Array | null, response: Uint8Array | null, ack: number) {
  if (request === null && response === null && ack === 0) return null;
  if (
    !(request instanceof Uint8Array) ||
    !(response === null || response instanceof Uint8Array) ||
    (ack !== 0 && ack !== 1)
  )
    throw Error("invalid-custody");
  return {
    request: Buffer.from(request),
    response: response === null ? null : Buffer.from(response),
    acknowledged: ack === 1,
  };
}

function decode(row: Row): CloseState {
  const state = copyClose({
    pins: { definition: row.definition, election: row.code },
    writer: row.writer,
    head: { size: row.size, root: row.root },
    serial: row.serial,
    freeze: slot(row.freeze_request, row.freeze_response, row.freeze_ack),
    voting: slot(row.voting_request, row.voting_response, row.voting_ack),
  });
  if (encode(state, row.authority_id, row.reservation_id).checksum !== row.checksum)
    throw Error("invalid-custody");
  return state;
}

function identifier(id: unknown): string {
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) throw Error("invalid-custody");
  return id;
}

/** Only explicit creation seeds a fresh ledger from an acknowledged freeze. */
export function openSqliteCloseCustody(
  path: string,
  pins: Pins,
  authority: Pick<SQLiteCustody, "id" | "snapshot">,
  create = false,
): SQLiteCloseCustody {
  if (!path || path === ":memory:" || /^file:/i.test(path) || typeof create !== "boolean")
    throw Error("invalid-custody");
  const trusted = { definition: pins.definition, election: pins.election };
  const reservation = identifier(authority?.id);
  if (typeof authority.snapshot !== "function") throw Error("invalid-custody");
  function active(state: CloseState) {
    const frozen = authority.snapshot();
    if (authority.id !== reservation) throw Error("custody-mismatch");
    guardFreeze(frozen, trusted, state.writer, state.head, "frozen");
    return frozen;
  }
  const seed = create ? initialClose(authority.snapshot()) : undefined;
  if (
    seed &&
    (seed.pins.definition !== trusted.definition ||
      seed.pins.election !== trusted.election ||
      authority.id !== reservation)
  )
    throw Error("custody-mismatch");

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
    if (
      !info.isFile() ||
      info.dev !== dev ||
      info.ino !== ino ||
      info.nlink !== 1n ||
      info.mode & 0o077n
    )
      throw Error("invalid-custody");
  }
  checkFile();
  const db = new DatabaseSync(url.href + "?mode=rw");
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (seed) {
      const created = randomBytes(32).toString("hex");
      db.exec("BEGIN IMMEDIATE;" + schema);
      db.prepare(`INSERT INTO close_custody(id,authority_id,reservation_id,${columns})
        VALUES(1,?,?,${params})`).run(
        created,
        reservation,
        ...encode(seed, created, reservation).args,
      );
      active(seed);
      checkFile();
      db.exec("COMMIT");
    }
    const app = statement<{ application_id: number }>(db, "PRAGMA application_id");
    const version = statement<{ user_version: number }>(db, "PRAGMA user_version");
    function checkVersion() {
      if (app.get()?.application_id !== application || version.get()?.user_version !== 1)
        throw Error("invalid-custody");
    }
    checkVersion();
    const names = db
      .prepare(`SELECT group_concat(name, ',' ORDER BY cid) AS names
      FROM pragma_table_info('close_custody')`)
      .get()?.["names"];
    if (names !== "id,authority_id,reservation_id," + columns) throw Error("invalid-custody");
    // Reject malformed sizes before bringing potentially large blobs into JS.
    const read = statement<Row>(
      db,
      `
      SELECT authority_id,reservation_id,${columns} FROM close_custody
      WHERE id=1 AND (SELECT count(*) FROM close_custody)=1
      AND length(CAST(authority_id AS BLOB))=64 AND length(CAST(reservation_id AS BLOB))=64
      AND length(CAST(definition AS BLOB))=64 AND length(CAST(code AS BLOB))=64
      AND length(CAST(writer AS BLOB)) BETWEEN 1 AND 63 AND instr(writer,char(0))=0
      AND length(CAST(root AS BLOB))=64 AND length(CAST(checksum AS BLOB))=64
      AND size BETWEEN 1 AND 256 AND serial BETWEEN 0 AND 6
      AND freeze_ack IN (0,1) AND voting_ack IN (0,1)
      AND (freeze_request IS NULL OR length(freeze_request) BETWEEN 1 AND ${freezeRequestLimit})
      AND (freeze_response IS NULL OR length(freeze_response)=1)
      AND (voting_request IS NULL OR length(voting_request) BETWEEN 1 AND ${votingRequestLimit})
      AND (voting_response IS NULL OR length(voting_response) BETWEEN 1 AND ${votingResponseLimit})`,
    );
    const write = db.prepare(`UPDATE close_custody SET (${columns})=(${params})
      WHERE id=1 AND authority_id=? AND reservation_id=? AND serial=?`);
    const matches = db.prepare(`SELECT 1 FROM close_custody WHERE id=1 AND authority_id=?
      AND reservation_id=? AND (${columns}) IS (${params}) AND (SELECT count(*) FROM close_custody)=1`);
    const id = identifier(
      db
        .prepare(`SELECT authority_id FROM close_custody
      WHERE id=1 AND length(CAST(authority_id AS BLOB))=64`)
        .get()?.["authority_id"],
    );
    let seen: { serial: number; checksum: string } | undefined;
    function observe() {
      if (!db.isOpen) throw Error("custody-closed");
      checkFile();
      checkVersion();
      const row = read.get();
      if (!row) throw Error("invalid-custody");
      const current = decode(row);
      if (
        row.authority_id !== id ||
        row.reservation_id !== reservation ||
        current.pins.definition !== trusted.definition ||
        current.pins.election !== trusted.election ||
        (seen &&
          (current.serial < seen.serial ||
            (current.serial === seen.serial && row.checksum !== seen.checksum)))
      )
        throw Error("custody-mismatch");
      const frozen = active(current);
      seen = { serial: current.serial, checksum: row.checksum };
      return { current, frozen };
    }
    observe();
    return Object.freeze<SQLiteCloseCustody>({
      id,
      reservationId: reservation,
      snapshot: () => observe().current,
      change(prior, action) {
        if (!db.isOpen) throw Error("custody-closed");
        const expected = copyClose(prior);
        checkFile();
        db.exec("BEGIN IMMEDIATE");
        try {
          const { current, frozen } = observe();
          if (!sameClose(current, expected)) throw Error("custody-mismatch");
          const next = advanceClose(current, frozen, action);
          const data = encode(next, id, reservation);
          if (
            next.serial !== current.serial &&
            (write.run(...data.args, id, reservation, current.serial).changes !== 1 ||
              !matches.get(id, reservation, ...data.args))
          )
            throw Error("invalid-custody");
          active(next);
          checkFile();
          checkVersion();
          db.exec("COMMIT");
          seen = { serial: next.serial, checksum: data.checksum };
          return next;
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK");
          throw error;
        }
      },
      close() {
        if (db.isOpen) db.close();
      },
    });
  } catch (error) {
    db.close();
    throw error;
  }
}
