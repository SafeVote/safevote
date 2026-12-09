import { createHash } from "node:crypto";
import { statement } from "./sqlite.ts";
import { DatabaseSync } from "node:sqlite";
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
import { B, W, read, verify, audit, publicKey, signature, checkEnvelope } from "./shared.ts";
const { need } = B;
const now = () => Math.floor(Date.now() / 1000);
export const maximum = 1048576;

function transaction(db, fn) {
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

export async function openIntake(directory, clock = now, initialize = false) {
  const trust = read(join(directory, "election.json")),
    [pin, cfg] = trust;
  verify("box-config", trust, []);
  const e = await B.election(pin, cfg);
  const secret = read(join(directory, "key.json"));
  need(publicKey(secret) === e.intake, "wrong-intake-key");
  const roll = read(join(directory, "roll.json"));
  let h = await B.empty(),
    previous = "";
  need(roll.length === e.eligible);
  for (const key of roll) {
    need(previous < key && !e.keys.includes(key), "invalid-roll");
    h = await B.addKey(h, key);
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
      db.exec(`CREATE TABLE election (id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL, frozen INTEGER NOT NULL, terminal TEXT);
    CREATE TABLE admissions (slot INTEGER PRIMARY KEY, voter TEXT NOT NULL, revision INTEGER NOT NULL,
      received INTEGER NOT NULL, packet TEXT NOT NULL, receipt TEXT NOT NULL, UNIQUE(voter,revision));`);
      db.prepare("INSERT INTO election VALUES (1,?,0,NULL)").run(pin);
    });
  const state = db.prepare("SELECT * FROM election WHERE id=1");
  need(state.get()?.pin === pin, "wrong-database");
  need(db.prepare("PRAGMA quick_check").get().quick_check === "ok", "damaged-database");
  const { n, last } = statement<{ n: number; last: number }>(
    db,
    "SELECT COUNT(*) n, MAX(slot) last FROM admissions",
  ).get();
  need(n === 0 || last === n - 1, "incomplete-database");
  type Admission = { packet: string; receipt: string; revision: number };
  const find = statement<Pick<Admission, "packet" | "receipt">>(
    db,
    "SELECT packet,receipt FROM admissions WHERE voter=? AND revision=?",
  );
  const latest = statement<Admission>(
    db,
    "SELECT revision,receipt,packet FROM admissions WHERE voter=? ORDER BY revision DESC LIMIT 1",
  );
  const head = statement<{ slot: number; received: number }>(
    db,
    "SELECT slot,received FROM admissions ORDER BY slot DESC LIMIT 1",
  );
  const insert = db.prepare("INSERT INTO admissions VALUES(?,?,?,?,?,?)");
  function lookup(voter) {
    need(keys.has(voter), "unknown-key");
    const row = latest.get(voter);
    return row ? [JSON.parse(row.packet), JSON.parse(row.receipt)] : null;
  }
  async function accept(packet) {
    const [body, sig] = W.arr(packet, 2);
    const [voter, rev] = W.arr(body, 3);
    need(keys.has(voter), "unknown-key");
    const revision = B.number(rev);
    const bytes = JSON.stringify(packet);
    need(
      bytes.length <= maximum && typeof sig === "string" && sig.length === 512,
      "invalid-envelope",
    );
    // A guessed revision must not reveal whether this key has voted.
    const id = W.hex(await B.tracker(e, body));
    need(await W.signed(voter, W.raw(id, 32), sig), "invalid-voter-signature");
    const retry = () => {
      const old = find.get(voter, revision);
      if (!old) return null;
      need(old.packet === bytes, "revision-conflict");
      return JSON.parse(old.receipt);
    };
    const existing = retry();
    if (existing) return existing;
    need(revision === (latest.get(voter)?.revision || 0) + 1, "revision-conflict");
    const checked = await checkEnvelope(trust, packet);
    need(checked.tracker === id && checked.electionPin === pin, "verifier-disagreement");
    // The receipt digest is computed synchronously inside the transaction.
    return transaction(db, () => {
      const prior = retry();
      if (prior) return prior;
      const time = clock(),
        last = head.get(),
        slot = last ? last.slot + 1 : 0;
      need(!state.get().frozen && time >= e.start && time < e.stop, "outside-window");
      need(slot < 0xffffffff && (!last || time >= last.received), "invalid-clock-or-size");
      need(revision === (latest.get(voter)?.revision || 0) + 1, "revision-conflict");
      const msg = createHash("sha256")
        .update("SafeVote/box-1/accepted\0")
        .update(e.bytes)
        .update(W.word(slot))
        .update(W.word(time))
        .update(W.raw(id, 32))
        .digest();
      const ticket = [pin, String(slot), String(time), id, signature(secret, msg)];
      insert.run(slot, voter, revision, time, bytes, JSON.stringify(ticket));
      return ticket;
    });
  }
  function freeze(file) {
    transaction(db, () => {
      need(clock() >= e.stop, "still-open");
      db.exec("UPDATE election SET frozen=1 WHERE id=1");
    });
    // A second export from the frozen database is safe after an interrupted write.
    const tmp = file + "." + W.hex(B.random(12)) + ".tmp";
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try {
        const line = (s) => {
          const bytes = Buffer.from(s + "\n");
          for (let i = 0; i < bytes.length;) i += writeSync(fd, bytes, i);
        };
        line(JSON.stringify(["sv-box-1", cfg]));
        for (const k of roll) line(JSON.stringify(["key", k]));
        for (const row of db
          .prepare("SELECT packet,receipt FROM admissions ORDER BY slot")
          .iterate())
          line('["cast",' + row.packet + "," + row.receipt + "]");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      const summary = audit("inspect", pin, tmp);
      transaction(db, () => {
        const prior = state.get().terminal;
        need(prior === null || prior === summary.close, "frozen-board-changed");
        db.prepare("UPDATE election SET terminal=? WHERE id=1").run(summary.close);
      });
      linkSync(tmp, file);
      return summary;
    } finally {
      unlinkSync(tmp);
    }
  }
  return { trust, e, accept, lookup, freeze, close: () => db.close() };
}

export function checkFrozen(directory, summary) {
  const db = new DatabaseSync(join(directory, "box.sqlite"), { readOnly: true });
  try {
    const s = db.prepare("SELECT * FROM election WHERE id=1").get();
    need(
      s?.frozen === 1 && s.pin === summary.electionPin && s.terminal === summary.close,
      "wrong-frozen-board",
    );
  } finally {
    db.close();
  }
}
