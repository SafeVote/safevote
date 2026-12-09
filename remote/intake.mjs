import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { openSync, writeSync, closeSync, fsyncSync } from "node:fs";
import { B, W, read, verify, publicKey, signature, checkEnvelope } from "./shared.mjs";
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

export async function openIntake(directory, clock = now) {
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
  const db = new DatabaseSync(join(directory, "box.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS election (id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL, frozen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admissions (slot INTEGER PRIMARY KEY, voter TEXT NOT NULL, revision INTEGER NOT NULL,
      received INTEGER NOT NULL, packet TEXT NOT NULL, receipt TEXT NOT NULL, UNIQUE(voter,revision));`);
  db.prepare("INSERT OR IGNORE INTO election VALUES (1,?,0)").run(pin);
  const state = db.prepare("SELECT * FROM election WHERE id=1");
  need(state.get().pin === pin, "wrong-database");
  const find = db.prepare("SELECT packet,receipt FROM admissions WHERE voter=? AND revision=?");
  const latest = db.prepare(
    "SELECT revision,receipt,packet FROM admissions WHERE voter=? ORDER BY revision DESC LIMIT 1",
  );
  const head = db.prepare("SELECT slot,received FROM admissions ORDER BY slot DESC LIMIT 1");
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
    need(bytes.length <= maximum && typeof sig === "string" && sig.length === 512, "invalid-envelope");
    const retry = () => {
      const old = find.get(voter, revision);
      if (!old) return null;
      need(old.packet === bytes, "revision-conflict");
      return JSON.parse(old.receipt);
    };
    const existing = retry();
    if (existing) return existing;
    need(revision === (latest.get(voter)?.revision || 0) + 1, "revision-conflict");
    const id = W.hex(await B.tracker(e, body));
    need(await W.signed(voter, W.raw(id, 32), sig), "invalid-voter-signature");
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
    const fd = openSync(file, "wx", 0o600);
    try {
      const line = (s) => {
        const bytes = Buffer.from(s + "\n");
        for (let i = 0; i < bytes.length;) i += writeSync(fd, bytes, i);
      };
      line(JSON.stringify(["sv-box-1", cfg]));
      for (const k of roll) line(JSON.stringify(["key", k]));
      for (const row of db.prepare("SELECT packet,receipt FROM admissions ORDER BY slot").iterate())
        line('["cast",' + row.packet + "," + row.receipt + "]");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
  return { trust, e, accept, lookup, freeze, close: () => db.close() };
}
