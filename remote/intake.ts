import { createHash } from "node:crypto";
import { statement } from "./sqlite.ts";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { join } from "node:path";
import {
  existsSync,
  linkSync,
  unlinkSync,
  openSync,
  writeSync,
  closeSync,
  fsyncSync,
} from "node:fs";
import {
  B,
  W,
  read,
  verify,
  audit,
  publicKey,
  signature,
  checkEnvelope,
  type Election,
  type Need,
  type ProposedClose,
  type Receipt,
} from "./shared.ts";
const need: Need = B.need;
const now = (): number => Math.floor(Date.now() / 1000);
export const maximum = 1048576;

/** The latest admitted envelope for a voting key with its receipt, as stored. */
export type Admitted = [envelope: unknown, receipt: unknown];
/** The single-writer SQLite ballot box behind one election's intake key. */
export type Intake = {
  /** The pinned configuration exactly as read, after Lean and `B.election` accepted it. */
  trust: unknown;
  e: Election;
  votingTime(): number;
  accept(packet: unknown): Promise<Receipt>;
  /** Refuses a key outside the roll with `unknown-key`. Reads memory and writes nothing. */
  enrolled(voter: string): void;
  lookup(voter: string): Admitted | null;
  freeze(file: string): ProposedClose;
  close(): void;
};
/** `ended` is the deadline's latch: this box has read its clock at the deadline or later. */
type ElectionRow = { pin: string; frozen: number; terminal: string | null; ended: number };
type AdmissionRow = { packet: string; receipt: string; revision: number };

const isList = (value: unknown): value is unknown[] => Array.isArray(value);
function text(value: SQLOutputValue | undefined): string {
  if (typeof value !== "string") throw Error("damaged-database");
  return value;
}
function receiptOf(json: string): Receipt {
  const value: unknown = JSON.parse(json);
  const [pin, slot, time, tracker, mark] = isList(value) && value.length === 5 ? value : [];
  if (
    typeof pin !== "string" ||
    typeof slot !== "string" ||
    typeof time !== "string" ||
    typeof tracker !== "string" ||
    typeof mark !== "string"
  )
    throw Error("damaged-database");
  return [pin, slot, time, tracker, mark];
}

function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export async function openIntake(
  directory: string,
  clock: () => number = now,
  initialize = false,
): Promise<Intake> {
  const trust = read(join(directory, "election.json"));
  verify("box-config", trust, []);
  const [pinned, cfg] = W.arr(trust, 2),
    pin = W.digits(pinned, 32);
  const e = await B.election(pin, cfg);
  const stored = read(join(directory, "key.json"));
  need(typeof stored === "string", "wrong-intake-key");
  const secret: string = stored;
  need(publicKey(secret) === e.intake, "wrong-intake-key");
  const listed = read(join(directory, "roll.json"));
  let h = await B.empty(),
    previous = "";
  need(isList(listed) && listed.length === e.eligible);
  const roll: string[] = [];
  for (const key of listed) {
    need(typeof key === "string" && previous < key && !e.keys.includes(key), "invalid-roll");
    // The roll hash chains each key onto the last.
    h = await B.addKey(h, key);
    roll.push(key);
    previous = key;
  }
  need(W.hex(h) === e.roll, "roll-mismatch");
  const keys = new Set(roll);
  const database = join(directory, "box.sqlite");
  if (initialize) closeSync(openSync(database, "wx", 0o600));
  else need(existsSync(database), "missing-database");
  const db = new DatabaseSync(database);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;`);
  if (initialize)
    transaction(db, () => {
      db.exec(`CREATE TABLE election (id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL, frozen INTEGER NOT NULL, terminal TEXT,
      ended INTEGER NOT NULL);
    CREATE TABLE admissions (slot INTEGER PRIMARY KEY, voter TEXT NOT NULL, revision INTEGER NOT NULL,
      received INTEGER NOT NULL, packet TEXT NOT NULL, receipt TEXT NOT NULL, UNIQUE(voter,revision));`);
      db.prepare("INSERT INTO election VALUES (1,?,0,NULL,0)").run(pin);
    });
  const election = statement<ElectionRow>(db, "SELECT * FROM election WHERE id=1");
  const state = (): ElectionRow => {
    const row = election.get();
    if (!row) throw Error("wrong-database");
    return row;
  };
  need(election.get()?.pin === pin, "wrong-database");
  need(
    statement<{ quick_check: string }>(db, "PRAGMA quick_check").get()?.quick_check === "ok",
    "damaged-database",
  );
  const extent = statement<{ n: number; last: number | null }>(
    db,
    "SELECT COUNT(*) n, MAX(slot) last FROM admissions",
  ).get();
  need(extent && (extent.n === 0 || extent.last === extent.n - 1), "incomplete-database");
  const find = statement<Pick<AdmissionRow, "packet" | "receipt">>(
    db,
    "SELECT packet,receipt FROM admissions WHERE voter=? AND revision=?",
  );
  const latest = statement<AdmissionRow>(
    db,
    "SELECT revision,receipt,packet FROM admissions WHERE voter=? ORDER BY revision DESC LIMIT 1",
  );
  const head = statement<{ slot: number; received: number }>(
    db,
    "SELECT slot,received FROM admissions ORDER BY slot DESC LIMIT 1",
  );
  const insert = db.prepare("INSERT INTO admissions VALUES(?,?,?,?,?,?)");
  function enrolled(voter: string): void {
    need(keys.has(voter), "unknown-key");
  }
  function lookup(voter: string): Admitted | null {
    enrolled(voter);
    const row = latest.get(voter);
    if (!row) return null;
    const packet: unknown = JSON.parse(row.packet),
      ticket: unknown = JSON.parse(row.receipt);
    return [packet, ticket];
  }
  async function accept(packet: unknown): Promise<Receipt> {
    const [body, sig] = W.arr(packet, 2);
    const [voter, rev] = W.arr(body, 3);
    if (typeof voter !== "string" || !keys.has(voter)) throw Error("unknown-key");
    const revision = B.number(rev);
    const bytes = JSON.stringify(packet);
    need(
      bytes.length <= maximum && typeof sig === "string" && sig.length === 512,
      "invalid-envelope",
    );
    // A guessed revision must not reveal whether this key has voted.
    const id = W.hex(await B.tracker(e, body));
    need(await W.signed(voter, W.raw(id, 32), sig), "invalid-voter-signature");
    const retry = (): Receipt | null => {
      const old = find.get(voter, revision);
      if (!old) return null;
      need(old.packet === bytes, "revision-conflict");
      return receiptOf(old.receipt);
    };
    const existing = retry();
    if (existing) return existing;
    need(revision === (latest.get(voter)?.revision || 0) + 1, "revision-conflict");
    const checked = await checkEnvelope(trust, packet);
    need(checked.tracker === id && checked.electionPin === pin, "verifier-disagreement");
    // The receipt digest is computed synchronously inside the transaction.
    const admitted = transaction(db, (): Receipt | null => {
      const prior = retry();
      if (prior) return prior;
      const time = clock(),
        last = head.get(),
        slot = last ? last.slot + 1 : 0,
        { frozen, ended } = state();
      // The deadline is a latch. Once this box has read its clock at the deadline
      // it admits nothing more, whatever the clock reads later and after any
      // restart. The refusal follows the commit: thrown here, it would undo the latch.
      if (time >= e.stop) {
        if (!ended) db.exec("UPDATE election SET ended=1 WHERE id=1");
        return null;
      }
      need(!frozen && !ended && time >= e.start, "outside-window");
      need(slot < 0xffffffff && (!last || time >= last.received), "invalid-clock-or-size");
      need(revision === (latest.get(voter)?.revision || 0) + 1, "revision-conflict");
      const msg = createHash("sha256")
        .update("SafeVote/box-1/accepted\0")
        .update(e.bytes)
        .update(W.word(slot))
        .update(W.word(time))
        .update(W.raw(id, 32))
        .digest();
      const ticket: Receipt = [pin, String(slot), String(time), id, signature(secret, msg)];
      insert.run(slot, voter, revision, time, bytes, JSON.stringify(ticket));
      return ticket;
    });
    need(admitted, "outside-window");
    return admitted;
  }
  function freeze(file: string): ProposedClose {
    transaction(db, () => {
      need(clock() >= e.stop, "still-open");
      db.exec("UPDATE election SET frozen=1, ended=1 WHERE id=1");
    });
    // A second export from the frozen database is safe after an interrupted write.
    const tmp = file + "." + W.hex(B.random(12)) + ".tmp";
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try {
        const line = (s: string): void => {
          const bytes = Buffer.from(s + "\n");
          for (let i = 0; i < bytes.length;) i += writeSync(fd, bytes, i);
        };
        line(JSON.stringify(["sv-box-1", cfg]));
        for (const k of roll) line(JSON.stringify(["key", k]));
        for (const row of db
          .prepare("SELECT packet,receipt FROM admissions ORDER BY slot")
          .iterate())
          line('["cast",' + text(row["packet"]) + "," + text(row["receipt"]) + "]");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      const summary = audit("inspect", pin, tmp);
      transaction(db, () => {
        const prior = state().terminal;
        need(prior === null || prior === summary.close, "frozen-board-changed");
        db.prepare("UPDATE election SET terminal=? WHERE id=1").run(summary.close);
      });
      linkSync(tmp, file);
      return summary;
    } finally {
      unlinkSync(tmp);
    }
  }
  const votingTime = (): number => (state().ended ? Math.max(e.stop, clock()) : clock());
  return { trust, e, votingTime, accept, enrolled, lookup, freeze, close: () => db.close() };
}

export function checkFrozen(
  directory: string,
  summary: { electionPin: string; close: string },
): void {
  const db = new DatabaseSync(join(directory, "box.sqlite"), { readOnly: true });
  try {
    const s = statement<ElectionRow>(db, "SELECT * FROM election WHERE id=1").get();
    need(
      s?.frozen === 1 && s.pin === summary.electionPin && s.terminal === summary.close,
      "wrong-frozen-board",
    );
  } finally {
    db.close();
  }
}
