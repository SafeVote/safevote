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
  closeStages,
  initialClose,
  sameClose,
  requestLimit,
  responseLimit,
  type CloseStage,
  type CloseAction,
  type CloseState,
} from "./close-custody.ts";
import type { CloseBinding } from "./persistence.ts";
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
const prefix = {
  freeze: "freeze",
  voting: "voting",
  canvass: "canvass",
  "close-witness": "close_witness",
  guardians: "guardians",
  counts: "counts",
  "count-witness": "count_witness",
} as const satisfies Record<CloseStage, string>;
type Prefix = (typeof prefix)[CloseStage];
const stages = closeStages.map((stage) => prefix[stage]);
const schema = `
  CREATE TABLE close_custody (
    id INTEGER PRIMARY KEY CHECK(id=1),
    authority_id TEXT NOT NULL, reservation_id TEXT NOT NULL,
    definition TEXT NOT NULL, code TEXT NOT NULL, writer TEXT NOT NULL,
    size INTEGER NOT NULL, root TEXT NOT NULL, serial INTEGER NOT NULL,
    ${stages.map((name) => `${name}_ack INTEGER NOT NULL`).join(",")},
    ${stages.map((name) => `${name}_request BLOB,${name}_response BLOB`).join(",")},
    checksum TEXT NOT NULL
  ) STRICT;
  CREATE TABLE count_prefix (
    ordinal INTEGER PRIMARY KEY CHECK(ordinal BETWEEN 0 AND 255),
    pair BLOB NOT NULL CHECK(length(pair) BETWEEN 10 AND ${responseLimit("counts")})
  ) STRICT;
  PRAGMA application_id=${application};
  PRAGMA user_version=4`;

type Row = Head & {
  authority_id: string;
  reservation_id: string;
  definition: string;
  code: string;
  writer: string;
  serial: number;
  checksum: string;
} & Record<`${Prefix}_ack`, number> &
  Record<`${Prefix}_${"request" | "response"}`, Uint8Array | null>;

const columns = [
  "definition,code,writer,size,root,serial",
  ...stages.map((name) => `${name}_ack`),
  ...stages.map((name) => `${name}_request,${name}_response`),
  "checksum",
].join(",");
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
    ...closeStages.map((stage) => Number(state[stage]?.acknowledged ?? false)),
  ];
  const bodies = closeStages.flatMap((stage) => [
    state[stage]?.request ?? null,
    state[stage]?.response ?? null,
  ]);
  // Include the boundary of every byte string and distinguish NULL from empty.
  const hash = createHash("sha256")
    .update("SVCC4\0")
    .update(JSON.stringify([id, reservation, header, bodies.map((b) => b?.length ?? null)]));
  for (const body of bodies) if (body) hash.update(body);
  hash.update(
    JSON.stringify([
      state.countPrefix.length,
      state.countPrefix.map((pair, ordinal) => [ordinal, pair.length]),
    ]),
  );
  for (const pair of state.countPrefix) hash.update(pair);
  const checksum = hash.digest("hex");
  return { args: [...header, ...bodies, checksum], checksum };
}

// SQLite already returns a fresh array per BLOB. Only use this view
// internally. copyClose validates and detaches the public snapshot.
function view(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function slot(row: Row, stage: CloseStage) {
  const name = prefix[stage];
  const request = row[`${name}_request`];
  const response = row[`${name}_response`];
  const ack = row[`${name}_ack`];
  if (request === null && response === null && ack === 0) return null;
  if (
    !(request instanceof Uint8Array) ||
    !(response === null || response instanceof Uint8Array) ||
    (ack !== 0 && ack !== 1)
  )
    throw Error("invalid-custody");
  return {
    request: view(request),
    response: response === null ? null : view(response),
    acknowledged: ack === 1,
  };
}

function decode(row: Row, countPrefix: Buffer[]): CloseState {
  const state = copyClose({
    pins: { definition: row.definition, election: row.code },
    writer: row.writer,
    head: { size: row.size, root: row.root },
    serial: row.serial,
    countPrefix,
    freeze: slot(row, "freeze"),
    voting: slot(row, "voting"),
    canvass: slot(row, "canvass"),
    "close-witness": slot(row, "close-witness"),
    guardians: slot(row, "guardians"),
    counts: slot(row, "counts"),
    "count-witness": slot(row, "count-witness"),
  });
  if (encode(state, row.authority_id, row.reservation_id).checksum !== row.checksum)
    throw Error("invalid-custody");
  return state;
}

function identifier(id: unknown): string {
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) throw Error("invalid-custody");
  return id;
}

function ledgerReader(db: DatabaseSync) {
  const app = statement<{ application_id: number }>(db, "PRAGMA application_id");
  const version = statement<{ user_version: number }>(db, "PRAGMA user_version");
  function checkVersion() {
    if (app.get()?.application_id !== application || version.get()?.user_version !== 4)
      throw Error("invalid-custody");
  }
  checkVersion();
  const names = db
    .prepare(`SELECT group_concat(name, ',' ORDER BY cid) AS names
    FROM pragma_table_info('close_custody','main')`)
    .get()?.["names"];
  if (names !== "id,authority_id,reservation_id," + columns) throw Error("invalid-custody");
  if (
    !db
      .prepare(`SELECT 1 FROM pragma_table_list WHERE schema='main' AND name='count_prefix'
    AND type='table' AND strict=1 AND ncol=2 AND
    (SELECT group_concat(name, ',' ORDER BY cid) FROM pragma_table_info('count_prefix','main'))='ordinal,pair'`)
      .get()
  )
    throw Error("invalid-custody");
  // Validate the whole sequence in the same snapshot before transferring
  // any child BLOB. A short but contiguous prefix still needs its checksum.
  const bounds = db.prepare(`SELECT 1 FROM (
    SELECT count(*) AS n, min(ordinal) AS lo, max(ordinal) AS hi,
      count(DISTINCT ordinal) AS unique_n, sum(length(pair)) AS total,
      min(typeof(ordinal)='integer' AND typeof(pair)='blob' AND length(pair)>=10) AS valid
    FROM (SELECT ordinal,pair FROM main.count_prefix LIMIT 257))
    WHERE n=0 OR (?=16 AND n<=256 AND lo=0 AND hi=n-1 AND unique_n=n AND valid=1
      AND total<=${responseLimit("counts")})`);
  const children = statement<{ pair: Uint8Array }>(
    db,
    "SELECT pair FROM main.count_prefix ORDER BY ordinal",
  );
  function readPrefix(serial: number) {
    if (!bounds.get(serial)) throw Error("invalid-custody");
    return children.all().map(({ pair }) => view(pair));
  }
  // Reject malformed sizes before bringing potentially large blobs into JS.
  const limits = closeStages.map((stage) => {
    const name = prefix[stage];
    return `AND ${name}_ack IN (0,1)
      AND (${name}_request IS NULL OR (typeof(${name}_request)='blob' AND length(${name}_request) BETWEEN 1 AND ${requestLimit(stage)}))
      AND (${name}_response IS NULL OR (typeof(${name}_response)='blob' AND length(${name}_response) BETWEEN 1 AND ${responseLimit(stage)}))`;
  });
  const read = statement<Row>(
    db,
    `
    SELECT authority_id,reservation_id,${columns} FROM main.close_custody
    WHERE id=1 AND (SELECT count(*) FROM main.close_custody)=1
    AND length(CAST(authority_id AS BLOB))=64 AND length(CAST(reservation_id AS BLOB))=64
    AND length(CAST(definition AS BLOB))=64 AND length(CAST(code AS BLOB))=64
    AND length(CAST(writer AS BLOB)) BETWEEN 1 AND 63 AND instr(writer,char(0))=0
    AND length(CAST(root AS BLOB))=64 AND length(CAST(checksum AS BLOB))=64
    AND size BETWEEN 1 AND 256 AND serial BETWEEN 0 AND ${3 * closeStages.length}
    ${limits.join("\n")}`,
  );
  return { checkVersion, readPrefix, read };
}

/** The stopped ledger may name B while reservation custody still fences A. */
export function frozenLedgerRow(
  db: DatabaseSync,
  binding: CloseBinding,
): { state: CloseState; checksum: string; checksumFor(writer: string): string } {
  const { read, readPrefix } = ledgerReader(db);
  const stored = read.get();
  if (!stored) throw Error("invalid-custody");
  const state = decode(stored, readPrefix(stored.serial));
  if (stored.authority_id !== binding.id || stored.reservation_id !== binding.reservationId)
    throw Error("custody-mismatch");
  return {
    state,
    checksum: stored.checksum,
    checksumFor: (writer) =>
      encode({ ...state, writer }, stored.authority_id, stored.reservation_id).checksum,
  };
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
    const { checkVersion, readPrefix, read } = ledgerReader(db);
    const compare =
      "WHERE id=1 AND authority_id=? AND reservation_id=? AND serial=? AND checksum=?";
    const write = db.prepare(`UPDATE close_custody SET (${columns})=(${params}) ${compare}`);
    const revise = db.prepare(`UPDATE close_custody SET checksum=? ${compare}`);
    const append = db.prepare("INSERT INTO count_prefix(ordinal,pair) VALUES(?,?)");
    const compact = db.prepare("DELETE FROM count_prefix");
    const matches = db.prepare(`SELECT 1 FROM close_custody WHERE id=1 AND authority_id=?
      AND reservation_id=? AND (${columns}) IS (${params}) AND (SELECT count(*) FROM close_custody)=1`);
    const id = identifier(
      db
        .prepare(`SELECT authority_id FROM close_custody
      WHERE id=1 AND length(CAST(authority_id AS BLOB))=64`)
        .get()?.["authority_id"],
    );
    // Subrevisions share serial 16. A live reader must recognize its
    // previous bytes even after another writer compacts them into the batch.
    let seen:
      | {
          serial: number;
          checksum: string;
          k: number;
          bytes: Buffer;
          request?: string;
          writer: string;
        }
      | undefined;
    function revision(state: CloseState, checksum: string) {
      const { serial, countPrefix, counts } = state;
      const k = countPrefix.length;
      if (seen && seen.serial === serial && seen.k === k) {
        if (seen.checksum !== checksum) throw Error("custody-mismatch");
        return seen;
      }
      const bytes = counts?.response ? Buffer.from(counts.response) : Buffer.concat(countPrefix);
      const request = counts && createHash("sha256").update(counts.request).digest("hex");
      if (
        seen &&
        (state.writer !== seen.writer ||
          serial < seen.serial ||
          (serial === seen.serial && k < seen.k) ||
          (seen.request && request !== seen.request) ||
          !bytes.subarray(0, seen.bytes.length).equals(seen.bytes))
      )
        throw Error("custody-mismatch");
      return { serial, checksum, k, bytes, writer: state.writer, ...(request && { request }) };
    }
    function access(change?: { prior: CloseState; action: CloseAction }) {
      if (!db.isOpen) throw Error("custody-closed");
      checkFile();
      db.exec(change ? "BEGIN IMMEDIATE" : "BEGIN");
      try {
        checkVersion();
        const row = read.get();
        if (!row) throw Error("invalid-custody");
        const current = decode(row, readPrefix(row.serial));
        if (
          row.authority_id !== id ||
          row.reservation_id !== reservation ||
          current.pins.definition !== trusted.definition ||
          current.pins.election !== trusted.election
        )
          throw Error("custody-mismatch");
        let observed = revision(current, row.checksum);
        const frozen = active(current);
        let next = current;
        if (change) {
          if (!sameClose(current, change.prior)) throw Error("custody-mismatch");
          next = advanceClose(current, frozen, change.action);
          const k = current.countPrefix.length;
          if (next.serial !== current.serial || next.countPrefix.length !== k) {
            const data = encode(next, id, reservation);
            const key = [id, reservation, current.serial, row.checksum];
            if (next.serial === current.serial) {
              const pair = next.countPrefix[k];
              if (
                !pair ||
                append.run(k, pair).changes !== 1 ||
                revise.run(data.checksum, ...key).changes !== 1
              )
                throw Error("invalid-custody");
            } else {
              if (
                write.run(...data.args, ...key).changes !== 1 ||
                (k && compact.run().changes !== k)
              )
                throw Error("invalid-custody");
            }
            const saved = readPrefix(next.serial);
            if (
              !matches.get(id, reservation, ...data.args) ||
              saved.length !== next.countPrefix.length ||
              !saved.every((pair, i) => next.countPrefix[i]?.equals(pair))
            )
              throw Error("invalid-custody");
            observed = revision(next, data.checksum);
          }
          active(next);
        }
        checkFile();
        checkVersion();
        db.exec("COMMIT");
        seen = observed;
        return next;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    access();
    return Object.freeze<SQLiteCloseCustody>({
      id,
      reservationId: reservation,
      snapshot: () => access(),
      change(prior, action) {
        return access({ prior: copyClose(prior), action });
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
