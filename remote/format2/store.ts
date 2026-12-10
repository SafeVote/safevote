// Single SQLite database per synthetic election. Checkpoint signers never
// run inside a transaction. A committed reservation survives their failure.
import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync } from "node:fs";
import { statement } from "../sqlite.ts";
import type { Persistence, Snapshot, Slot, Transaction } from "./persistence.ts";
import { verifyHead, type Pins, type Head } from "./recording.ts";
import { recordingStore, type RecordingStore } from "./coordinator.ts";
export type { RecordingStore, Witness } from "./coordinator.ts";
const schema = `
  CREATE TABLE election (
    id INTEGER PRIMARY KEY CHECK(id=1), definition TEXT NOT NULL, code TEXT NOT NULL
  ) STRICT;
  CREATE TABLE history (
    size INTEGER PRIMARY KEY, root TEXT NOT NULL, history BLOB NOT NULL
  ) STRICT;
  CREATE TABLE frozen (
    id INTEGER PRIMARY KEY CHECK(id=1), size INTEGER NOT NULL REFERENCES history(size), root TEXT NOT NULL
  ) STRICT;
  CREATE TABLE slots (
    position INTEGER PRIMARY KEY REFERENCES history(size),
    payload BLOB NOT NULL, credential BLOB NOT NULL, note BLOB, UNIQUE(payload, credential)
  ) STRICT;
  CREATE TABLE journal (
    election INTEGER NOT NULL CHECK(election=1) REFERENCES frozen(id),
    stage TEXT PRIMARY KEY CHECK(length(stage) BETWEEN 1 AND 32),
    request BLOB NOT NULL CHECK(length(request) BETWEEN 1 AND 16778240),
    response BLOB NOT NULL CHECK(length(response) BETWEEN 1 AND 16777216)
  ) STRICT;
  CREATE UNIQUE INDEX one_pending ON slots((1)) WHERE note IS NULL;
`;
// DatabaseSync cannot wait for a second connection on the same event loop
// while an async transaction is yielding. Queue only the short storage calls.
// BEGIN IMMEDIATE also serializes writers from other processes.
let next: Promise<void> = Promise.resolve();
function atomic<T>(db: DatabaseSync, action: () => Promise<T>): Promise<T> {
  const result = next.then(async () => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = await action();
      db.exec("COMMIT");
      return value;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
  next = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function sqlite(db: DatabaseSync): Persistence {
  const first = statement<Snapshot>(db, "SELECT * FROM history ORDER BY size LIMIT 1");
  const latest = statement<Snapshot>(db, "SELECT * FROM history ORDER BY size DESC LIMIT 1");
  const at = statement<Snapshot>(db, "SELECT * FROM history WHERE size=?");
  const existing = statement<Slot>(db, "SELECT * FROM slots WHERE payload=? AND credential=?");
  const pending = statement<Slot>(db, "SELECT * FROM slots WHERE note IS NULL");
  const frozen = statement<Head>(db, "SELECT size, root FROM frozen WHERE id=1");

  const journal = statement<{ request: Uint8Array; response: Uint8Array }>(
    db,
    "SELECT request,response FROM journal WHERE stage=?",
  );
  const tx: Transaction = {
    async first() {
      const row = first.get();
      if (!row) throw Error("missing-history");
      return row;
    },
    async latest() {
      const row = latest.get();
      if (!row) throw Error("missing-history");
      return row;
    },
    async at(position) {
      return at.get(position);
    },
    async pending() {
      return pending.get();
    },
    async frozen() {
      return frozen.get();
    },
    async existing(payload, credential) {
      return existing.get(payload, credential);
    },
    async reserve(position, payload, credential) {
      db.prepare("INSERT INTO slots(position,payload,credential) VALUES(?,?,?)").run(
        position,
        payload,
        credential,
      );
    },
    async commit(position, payload, credential, note, after) {
      db.prepare("INSERT INTO history VALUES(?,?,?)").run(after.size, after.root, after.history);
      const changed = db
        .prepare(
          "UPDATE slots SET note=? WHERE position=? AND payload=? AND credential=? AND note IS NULL",
        )
        .run(note, position, payload, credential);
      if (changed.changes !== 1) throw Error("damaged-history");
    },
    async freeze(head) {
      db.prepare("INSERT INTO frozen VALUES(1,?,?)").run(head.size, head.root);
    },
    async journal(stage) {
      return journal.get(stage);
    },
    async save(stage, request, response) {
      db.prepare("INSERT INTO journal VALUES(1,?,?,?)").run(stage, request, response);
    },
  };
  return { atomic: (fn) => atomic(db, () => fn(tx)), close: () => db.close() };
}

/** Creation is explicit and exclusive. Reopening cannot silently create a
 * new election on file loss. The caller supplies both trusted pins. */
export async function openRecordingStore(
  path: string,
  trusted: Pins,
  initial?: Uint8Array,
): Promise<RecordingStore> {
  const pins = { ...trusted };
  if (initial && initial.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
  const history = initial ? Buffer.from(initial) : undefined;
  const first = history ? await verifyHead(pins, history) : undefined;
  closeSync(openSync(path, first ? "wx" : "r+", 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON",
    );
    if (first && history)
      await atomic(db, async () => {
        db.exec(schema);
        db.prepare("INSERT INTO election VALUES(1,?,?)").run(pins.definition, pins.election);
        db.prepare("INSERT INTO history VALUES(?,?,?)").run(first.size, first.root, history);
      });
    if (
      !db
        .prepare("SELECT 1 FROM election WHERE id=1 AND definition=? AND code=?")
        .get(pins.definition, pins.election)
    )
      throw Error("wrong-election");
    const result = recordingStore(pins, sqlite(db));
    if (!first) await result.head();
    return result;
  } catch (error) {
    db.close();
    throw error;
  }
}
