// Independently held rehearsal state for one election. The checksum detects
// accidental damage. Restoring an older valid file before opening it cannot
// be detected here. Custody of this file and writer isolation remain external.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";
import type { Head, Pins } from "./recording.ts";
import {
  advanceCustody,
  copyCustody,
  initialCustody,
  sameCustody,
  type CustodyAction,
  type CustodyState,
} from "./reservation-custody.ts";

export interface SQLiteCustody {
  readonly id: string;
  snapshot(): CustodyState;
  change(prior: CustodyState, action: CustodyAction): CustodyState;
  close(): void;
}

const application = 0x53565243; // SVRC
const schema = `
  CREATE TABLE custody (
    id INTEGER PRIMARY KEY CHECK(id=1),
    authority_id TEXT NOT NULL,
    definition TEXT NOT NULL, code TEXT NOT NULL, writer TEXT NOT NULL,
    serial INTEGER NOT NULL, fenced INTEGER NOT NULL CHECK(fenced IN (0,1)),
    freeze TEXT NOT NULL CHECK(freeze IN ('open','intent','frozen')),
    size INTEGER NOT NULL, root TEXT NOT NULL, retired TEXT NOT NULL,
    position INTEGER, payload BLOB, credential BLOB, checksum TEXT NOT NULL,
    CHECK ((position IS NULL) = (payload IS NULL) AND (position IS NULL) = (credential IS NULL))
  ) STRICT;
  PRAGMA application_id=${application};
  PRAGMA user_version=3`;

interface Row extends Head {
  authority_id: string;
  definition: string;
  code: string;
  writer: string;
  serial: number;
  fenced: number;
  freeze: CustodyState["freeze"];
  retired: string;
  position: number | null;
  payload: Uint8Array | null;
  credential: Uint8Array | null;
  checksum: string;
}

function values(s: CustodyState, id: string) {
  const fields = [
    s.pins.definition,
    s.pins.election,
    s.writer,
    s.serial,
    Number(s.fenced),
    s.freeze,
    s.head.size,
    s.head.root,
    JSON.stringify(s.retired),
    s.pending?.position ?? null,
  ];
  const hash = createHash("sha256").update("SVRC3\0").update(id).update(JSON.stringify(fields));
  if (s.pending) {
    const { payload, credential } = s.pending;
    hash
      .update(JSON.stringify([payload.length, credential.length]))
      .update(payload)
      .update(credential);
  }
  const checksum = hash.digest("hex");
  return {
    args: [...fields, s.pending?.payload ?? null, s.pending?.credential ?? null, checksum],
    checksum,
  };
}

function decode(row: Row): CustodyState {
  let retired: unknown;
  try {
    retired = JSON.parse(row.retired);
  } catch {
    throw Error("invalid-custody");
  }
  if (
    !Array.isArray(retired) ||
    !retired.every((name): name is string => typeof name === "string") ||
    JSON.stringify(retired) !== row.retired
  )
    throw Error("invalid-custody");
  let pending = null;
  if (row.position !== null) {
    if (!(row.payload instanceof Uint8Array && row.credential instanceof Uint8Array))
      throw Error("invalid-custody");
    pending = {
      position: row.position,
      payload: Buffer.from(row.payload),
      credential: Buffer.from(row.credential),
    };
  } else if (row.payload !== null || row.credential !== null) throw Error("invalid-custody");
  const state = copyCustody({
    pins: { definition: row.definition, election: row.code },
    writer: row.writer,
    serial: row.serial,
    fenced: row.fenced === 1,
    freeze: row.freeze,
    retired,
    head: { size: row.size, root: row.root },
    pending,
  });
  if (values(state, row.authority_id).checksum !== row.checksum) throw Error("invalid-custody");
  return state;
}

/** Creation is explicit and exclusive. Reopening never seeds a missing file. */
export function openSqliteCustody(
  path: string,
  pins: Pins,
  initial?: { writer: string; head: Head },
): SQLiteCustody {
  if (!path || path === ":memory:" || /^file:/i.test(path)) throw Error("invalid-custody");
  const trusted = { definition: pins.definition, election: pins.election };
  const seed =
    initial === undefined ? undefined : initialCustody(trusted, initial.writer, initial.head);
  const url = pathToFileURL(path);
  const filename = fileURLToPath(url);
  const flags = constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = openSync(filename, seed ? flags | constants.O_CREAT | constants.O_EXCL : flags, 0o600);
  let identity;
  try {
    identity = fstatSync(fd);
  } finally {
    closeSync(fd);
  }
  const { dev, ino } = identity;
  function checkFile() {
    const info = lstatSync(filename);
    if (
      !info.isFile() ||
      info.dev !== dev ||
      info.ino !== ino ||
      info.nlink !== 1 ||
      info.mode & 0o077
    )
      throw Error("invalid-custody");
  }
  checkFile();
  const db = new DatabaseSync(url.href + "?mode=rw");
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    const columns =
      "definition,code,writer,serial,fenced,freeze,size,root,retired,position,payload,credential,checksum";
    const params = columns
      .split(",")
      .map(() => "?")
      .join(",");
    const created = seed && randomBytes(32).toString("hex");
    if (seed && created) {
      db.exec("BEGIN IMMEDIATE;" + schema);
      db.prepare(`INSERT INTO custody (id,authority_id,${columns}) VALUES(1,?,${params})`).run(
        created,
        ...values(seed, created).args,
      );
      db.exec("COMMIT");
    }
    const app = statement<{ application_id: number }>(db, "PRAGMA application_id");
    const version = statement<{ user_version: number }>(db, "PRAGMA user_version");
    // Earlier journals did not bind freeze state. They cannot attest to an
    // open election, even when the stored head and writer still match.
    function checkVersion() {
      if (app.get()?.application_id !== application || version.get()?.user_version !== 3)
        throw Error("invalid-custody");
    }
    checkVersion();
    if (
      !db
        .prepare(`SELECT 1 FROM pragma_table_info('custody')
      WHERE name='freeze' AND type='TEXT' AND "notnull"=1`)
        .get()
    )
      throw Error("invalid-custody");
    const row = statement<Row>(
      db,
      `SELECT authority_id,${columns}
      FROM custody WHERE id=1 AND (SELECT count(*) FROM custody)=1
      AND length(CAST(authority_id AS BLOB))=64
      AND length(CAST(definition AS BLOB))=64 AND length(CAST(code AS BLOB))=64
      AND instr(writer,char(0))=0 AND instr(retired,char(0))=0
      AND freeze IN ('open','intent','frozen') AND instr(freeze,char(0))=0
      AND serial BETWEEN 0 AND 9007199254740991 AND size BETWEEN 1 AND 256
      AND (position IS NULL OR position BETWEEN 1 AND 255)
      AND length(CAST(writer AS BLOB)) BETWEEN 1 AND 63 AND fenced IN (0,1)
      AND length(CAST(retired AS BLOB)) BETWEEN 2 AND 16897 AND length(CAST(root AS BLOB))=64
      AND (payload IS NULL OR length(payload) BETWEEN 1 AND 16777216)
      AND (credential IS NULL OR length(credential)<=1048576) AND length(CAST(checksum AS BLOB))=64`,
    );
    const id =
      created ??
      db
        .prepare(
          "SELECT authority_id FROM custody WHERE id=1 AND length(CAST(authority_id AS BLOB))=64",
        )
        .get()?.["authority_id"];
    if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) throw Error("invalid-custody");
    const write = db.prepare(
      `UPDATE custody SET (${columns})=(${params}) WHERE id=1 AND authority_id=?`,
    );
    // Read back the exact row, including NULLs and the credential boundary,
    // before returning an acknowledgement to the controller.
    const matches = db.prepare(`SELECT 1 FROM custody WHERE id=1 AND (${columns}) IS (${params})
      AND authority_id=? AND (SELECT count(*) FROM custody)=1`);
    let seen: { serial: number; checksum: string } | undefined;
    function snapshot(): CustodyState {
      if (!db.isOpen) throw Error("custody-closed");
      checkFile();
      checkVersion();
      const stored = row.get();
      if (!stored) throw Error("invalid-custody");
      const current = decode(stored);
      if (
        stored.authority_id !== id ||
        current.pins.definition !== trusted.definition ||
        current.pins.election !== trusted.election ||
        (seen &&
          (current.serial < seen.serial ||
            (current.serial === seen.serial && stored.checksum !== seen.checksum)))
      )
        throw Error("custody-mismatch");
      seen = { serial: current.serial, checksum: stored.checksum };
      return current;
    }
    snapshot();
    return Object.freeze<SQLiteCustody>({
      id,
      snapshot,
      change(prior, action) {
        if (!db.isOpen) throw Error("custody-closed");
        const expected = copyCustody(prior);
        checkFile();
        db.exec("BEGIN IMMEDIATE");
        try {
          const current = snapshot();
          if (!sameCustody(current, expected)) throw Error("custody-mismatch");
          const next = advanceCustody(current, action);
          const data = values(next, id);
          if (write.run(...data.args, id).changes !== 1 || !matches.get(...data.args, id))
            throw Error("invalid-custody");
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
