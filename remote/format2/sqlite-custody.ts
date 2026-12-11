// Independently held rehearsal state for one election. The checksum detects
// accidental damage. Restoring an older valid file before opening it cannot
// be detected here. Custody of this file and writer isolation remain external.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";
import type { CloseBinding } from "./persistence.ts";
import type { Head, Pins } from "./recording.ts";
import {
  advanceCustody,
  checkWinnerHistory,
  copyCustody,
  guardFreeze,
  initialCustody,
  sameCustody,
  type CustodyAction,
  type CustodyState,
  type Reservation,
} from "./reservation-custody.ts";

export interface SQLiteCustody {
  readonly id: string;
  snapshot(): CustodyState;
  change(prior: CustodyState, action: CustodyAction): CustodyState;
  closeBinding(): { binding: CloseBinding; acknowledged: boolean } | null;
  bindClose(binding: CloseBinding, acknowledged: boolean): void;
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
    position INTEGER, payload BLOB, credential BLOB,
    signer_id TEXT, signer_revision INTEGER, signer_digest TEXT,
    winner_before TEXT, winner_note BLOB, winner_root TEXT, winner_history TEXT,
    close_id TEXT, close_history TEXT, close_ack INTEGER CHECK(close_ack IN (0,1)),
    checksum TEXT NOT NULL,
    CHECK ((position IS NULL) = (payload IS NULL) AND (position IS NULL) = (credential IS NULL))
  ) STRICT;
  PRAGMA application_id=${application};
  PRAGMA user_version=6`;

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
  signer_id: string | null;
  signer_revision: number | null;
  signer_digest: string | null;
  winner_before: string | null;
  winner_note: Uint8Array | null;
  winner_root: string | null;
  winner_history: string | null;
  close_id: string | null;
  close_history: string | null;
  close_ack: number | null;
  checksum: string;
}

// The existing row already binds the reservation ID, both pins and the
// immutable frozen head. Pin the original close journal and exact SVA1 here.
interface ClosePin {
  id: string;
  historyDigest: string;
  acknowledged: boolean;
}
function digest(input: unknown): input is string {
  return typeof input === "string" && /^[0-9a-f]{64}$/.test(input);
}

function values(s: CustodyState, id: string, pin: ClosePin | null) {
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
  const hash = createHash("sha256").update("SVRC6\0").update(id).update(JSON.stringify(fields));
  if (s.pending) {
    const { payload, credential } = s.pending;
    hash
      .update(JSON.stringify([payload.length, credential.length]))
      .update(payload)
      .update(credential);
  }
  // A pending winner is one position beyond the stored head. Acknowledging
  // it advances that head but must preserve exactly the same witness bytes.
  const winner = s.winner;
  const winnerDigest = winner
    ? createHash("sha256")
        .update(
          JSON.stringify([
            winner.beforeDigest,
            winner.head.size,
            winner.head.root,
            winner.historyDigest,
            winner.note.length,
          ]),
        )
        .update(winner.note)
        .digest("hex")
    : null;
  const signer = [s.signer?.identity ?? null, s.signer?.revision ?? null, s.signer?.digest ?? null];
  const close = [
    pin?.id ?? null,
    pin?.historyDigest ?? null,
    pin ? Number(pin.acknowledged) : null,
  ];
  const base = hash.copy().digest("hex");
  const checksum = hash.update(JSON.stringify([...signer, winnerDigest, ...close])).digest("hex");
  return {
    args: [
      ...fields,
      s.pending?.payload ?? null,
      s.pending?.credential ?? null,
      ...signer,
      winner?.beforeDigest ?? null,
      winner?.note ?? null,
      winner?.head.root ?? null,
      winner?.historyDigest ?? null,
      ...close,
      checksum,
    ],
    checksum,
    base,
    winnerDigest,
  };
}

function decode(row: Row) {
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
  let signer = null;
  if (row.signer_id !== null || row.signer_revision !== null || row.signer_digest !== null) {
    if (!digest(row.signer_id) || row.signer_revision === null || !digest(row.signer_digest))
      throw Error("invalid-custody");
    signer = { identity: row.signer_id, revision: row.signer_revision, digest: row.signer_digest };
  }
  let winner = null;
  if (row.winner_note !== null) {
    if (
      !(row.winner_note instanceof Uint8Array) ||
      !digest(row.winner_before) ||
      !digest(row.winner_root) ||
      !digest(row.winner_history)
    )
      throw Error("invalid-custody");
    winner = {
      beforeDigest: row.winner_before,
      note: Buffer.from(row.winner_note),
      head: { size: row.size + Number(pending !== null), root: row.winner_root },
      historyDigest: row.winner_history,
    };
  } else if (row.winner_before !== null || row.winner_root !== null || row.winner_history !== null)
    throw Error("invalid-custody");
  const state = copyCustody({
    pins: { definition: row.definition, election: row.code },
    writer: row.writer,
    serial: row.serial,
    fenced: row.fenced === 1,
    freeze: row.freeze,
    retired,
    head: { size: row.size, root: row.root },
    pending,
    signer,
    winner,
  });
  let pin: ClosePin | null = null;
  if (row.close_id !== null || row.close_history !== null || row.close_ack !== null) {
    if (
      state.freeze !== "frozen" ||
      !digest(row.close_id) ||
      !digest(row.close_history) ||
      (row.close_ack !== 0 && row.close_ack !== 1)
    )
      throw Error("invalid-custody");
    pin = { id: row.close_id, historyDigest: row.close_history, acknowledged: row.close_ack === 1 };
  }
  const { checksum, base, winnerDigest } = values(state, row.authority_id, pin);
  if (checksum !== row.checksum) throw Error("invalid-custody");
  if (pin) checkWinnerHistory(state, pin.historyDigest);
  return { state, pin, checksum, base, winnerDigest };
}

const columns =
  "definition,code,writer,serial,fenced,freeze,size,root,retired,position,payload,credential,signer_id,signer_revision,signer_digest,winner_before,winner_note,winner_root,winner_history,close_id,close_history,close_ack,checksum";
const params = columns
  .split(",")
  .map(() => "?")
  .join(",");

function custodyReader(db: DatabaseSync, schemaName: "main" | "reservation") {
  const app = statement<{ application_id: number }>(db, `PRAGMA ${schemaName}.application_id`);
  const version = statement<{ user_version: number }>(db, `PRAGMA ${schemaName}.user_version`);
  // Earlier schemas cannot establish whether a signer grant was already issued.
  const layout = statement<{ names: string }>(
    db,
    `SELECT group_concat(name, ',' ORDER BY cid) AS names FROM pragma_table_info('custody','${schemaName}')
    WHERE (name <> 'freeze' OR (type='TEXT' AND "notnull"=1))
      AND (name NOT IN ('signer_id','signer_digest','winner_before','winner_root','winner_history','close_id','close_history') OR type='TEXT')
      AND (name <> 'winner_note' OR type='BLOB')
      AND (name NOT IN ('signer_revision','close_ack') OR type='INTEGER')`,
  );
  function checkVersion() {
    if (
      app.get()?.application_id !== application ||
      version.get()?.user_version !== 6 ||
      layout.get()?.names !== "id,authority_id," + columns
    )
      throw Error("invalid-custody");
  }
  checkVersion();
  const row = statement<Row>(
    db,
    `SELECT authority_id,${columns}
    FROM ${schemaName}.custody WHERE id=1 AND (SELECT count(*) FROM ${schemaName}.custody)=1
    AND length(CAST(authority_id AS BLOB))=64
    AND (signer_id IS NULL OR length(CAST(signer_id AS BLOB))=64)
    AND (signer_revision IS NULL OR signer_revision BETWEEN 0 AND 5)
    AND (signer_digest IS NULL OR length(CAST(signer_digest AS BLOB))=64)
    AND (winner_before IS NULL OR length(CAST(winner_before AS BLOB))=64)
    AND (winner_note IS NULL OR length(winner_note) BETWEEN 1 AND 1048576)
    AND (winner_root IS NULL OR length(CAST(winner_root AS BLOB))=64)
    AND (winner_history IS NULL OR length(CAST(winner_history AS BLOB))=64)
    AND (close_id IS NULL OR length(CAST(close_id AS BLOB))=64)
    AND (close_history IS NULL OR length(CAST(close_history AS BLOB))=64)
    AND (close_ack IS NULL OR close_ack IN (0,1))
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
  return { row, checkVersion };
}

/** Inspect a stopped, pre-close reservation copy attached read-only. */
export function readStoppedReservation(db: DatabaseSync, reservationId: string): CustodyState {
  const stored = custodyReader(db, "reservation").row.get();
  if (!stored) throw Error("invalid-custody");
  const { state, pin } = decode(stored);
  if (stored.authority_id !== reservationId || pin) throw Error("custody-mismatch");
  return state;
}

/** For the isolated SQLite rehearsal: spend the reviewed case and reserve
 * in one transaction on the same attached authority. The caller already
 * holds the primary lock and must roll back both writes on any error. */
export function reserveAttached(
  db: DatabaseSync,
  id: string,
  prior: CustodyState,
  reservation: Reservation,
): CustodyState {
  if (!db.isTransaction || !sameCustody(readStoppedReservation(db, id), prior))
    throw Error("custody-mismatch");
  const next = advanceCustody(prior, { kind: "reserve", reservation });
  const saved = db
    .prepare(
      `UPDATE reservation.custody SET (${columns})=(${params})
     WHERE id=1 AND authority_id=? AND checksum=?`,
    )
    .run(...values(next, id, null).args, id, values(prior, id, null).checksum);
  if (saved.changes !== 1 || !sameCustody(readStoppedReservation(db, id), next))
    throw Error("custody-mismatch");
  return next;
}

/** Read the attached reservation under the supervisor's joint transaction. */
export function frozenReservationRow(
  db: DatabaseSync,
  binding: CloseBinding,
): { state: CustodyState; checksum: string; checksumFor(next: CustodyState): string } {
  const stored = custodyReader(db, "reservation").row.get();
  if (!stored) throw Error("invalid-custody");
  const { state, checksum, pin } = decode(stored);
  if (
    stored.authority_id !== binding.reservationId ||
    !pin?.acknowledged ||
    pin.id !== binding.id ||
    pin.historyDigest !== binding.historyDigest
  )
    throw Error("custody-mismatch");
  return {
    state,
    checksum,
    checksumFor: (next) => values(next, stored.authority_id, pin).checksum,
  };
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
    const created = seed && randomBytes(32).toString("hex");
    if (seed && created) {
      db.exec("BEGIN IMMEDIATE;" + schema);
      db.prepare(`INSERT INTO custody (id,authority_id,${columns}) VALUES(1,?,${params})`).run(
        created,
        ...values(seed, created, null).args,
      );
      db.exec("COMMIT");
    }
    const { row, checkVersion } = custodyReader(db, "main");
    const storedId =
      created ??
      db
        .prepare(
          "SELECT authority_id FROM custody WHERE id=1 AND length(CAST(authority_id AS BLOB))=64",
        )
        .get()?.["authority_id"];
    if (!digest(storedId)) throw Error("invalid-custody");
    const id = storedId;
    const write = db.prepare(
      `UPDATE custody SET (${columns})=(${params}) WHERE id=1 AND authority_id=? AND checksum=?`,
    );
    // Read back the exact row, including NULLs and the credential boundary,
    // before returning an acknowledgement to the controller.
    const matches = db.prepare(`SELECT 1 FROM custody WHERE id=1 AND (${columns}) IS (${params})
      AND authority_id=? AND (SELECT count(*) FROM custody)=1`);
    // The signer advances within one reservation serial until acknowledgment.
    // The winner remains fixed through acknowledgment, fencing and freeze.
    // Only reserving the next position can retire it.
    function observation(
      state: CustodyState,
      pin: ClosePin | null,
      data: { base: string; winnerDigest: string | null; checksum: string },
    ) {
      return {
        serial: state.serial,
        writer: state.writer,
        base: data.base,
        signer: state.signer && { ...state.signer },
        stopped: state.signer && state.fenced ? data.checksum : null,
        pin,
        size: state.head.size + Number(state.pending !== null),
        winner: data.winnerDigest,
      };
    }
    let seen: ReturnType<typeof observation> | undefined;
    function observe() {
      if (!db.isOpen) throw Error("custody-closed");
      checkFile();
      checkVersion();
      const stored = row.get();
      if (!stored) throw Error("invalid-custody");
      const current = decode(stored);
      const { state, pin, base } = current;
      const next = observation(state, pin, current);
      if (
        stored.authority_id !== id ||
        state.pins.definition !== trusted.definition ||
        state.pins.election !== trusted.election ||
        (seen && state.freeze === "frozen" && state.writer !== seen.writer) ||
        (seen &&
          (state.serial < seen.serial || (state.serial === seen.serial && base !== seen.base))) ||
        (seen &&
          (next.size < seen.size ||
            (seen.winner && next.size === seen.size && next.winner !== seen.winner))) ||
        (seen?.stopped && seen.stopped !== current.checksum) ||
        (seen?.signer &&
          next.size === seen.size &&
          (state.pending
            ? !next.signer ||
              next.writer !== seen.writer ||
              next.signer.identity !== seen.signer.identity ||
              next.signer.revision < seen.signer.revision ||
              (next.signer.revision === seen.signer.revision &&
                next.signer.digest !== seen.signer.digest)
            : !next.winner)) ||
        (seen?.pin &&
          (pin?.id !== seen.pin.id ||
            pin.historyDigest !== seen.pin.historyDigest ||
            (seen.pin.acknowledged && !pin.acknowledged)))
      )
        throw Error("custody-mismatch");
      seen = next;
      return current;
    }
    type Entry = { state: CustodyState; pin: ClosePin | null };
    function update(change: (prior: Entry) => Entry) {
      if (!db.isOpen) throw Error("custody-closed");
      checkFile();
      db.exec("BEGIN IMMEDIATE");
      try {
        const prior = observe();
        const next = change(prior);
        const { state, pin } = next;
        const data = values(state, id, pin);
        if (
          next !== prior &&
          (write.run(...data.args, id, prior.checksum).changes !== 1 ||
            !matches.get(...data.args, id))
        )
          throw Error("invalid-custody");
        checkFile();
        checkVersion();
        db.exec("COMMIT");
        seen = observation(state, pin, data);
        return state;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    observe();
    return Object.freeze<SQLiteCustody>({
      id,
      snapshot: () => observe().state,
      change(prior, action) {
        const expected = copyCustody(prior);
        return update(({ state, pin }) => {
          if (!sameCustody(state, expected)) throw Error("custody-mismatch");
          return { state: advanceCustody(state, action), pin };
        });
      },
      closeBinding() {
        const { state, pin } = observe();
        if (!pin) return null;
        return {
          binding: {
            id: pin.id,
            reservationId: id,
            historyDigest: pin.historyDigest,
            head: state.head,
            pins: state.pins,
          },
          acknowledged: pin.acknowledged,
        };
      },
      bindClose(binding, acknowledged) {
        if (!binding || typeof acknowledged !== "boolean") throw Error("invalid-custody");
        const { id: ledger, reservationId, historyDigest, pins: scope, head } = binding;
        if (!digest(ledger) || !digest(reservationId) || !digest(historyDigest))
          throw Error("invalid-custody");
        if (reservationId !== id) throw Error("custody-mismatch");
        update((prior) => {
          const { state, pin } = prior;
          guardFreeze(state, scope, state.writer, head, "frozen");
          checkWinnerHistory(state, historyDigest);
          if (pin) {
            if (
              pin.id !== ledger ||
              pin.historyDigest !== historyDigest ||
              (pin.acknowledged && !acknowledged)
            )
              throw Error("custody-mismatch");
            if (acknowledged === pin.acknowledged) return prior;
          } else if (acknowledged) throw Error("custody-mismatch");
          return { state, pin: { id: ledger, historyDigest, acknowledged } };
        });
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
