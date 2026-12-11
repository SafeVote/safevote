// Single SQLite database per synthetic election. Checkpoint signers never
// run inside a transaction. A committed reservation survives their failure.
import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync } from "node:fs";
import { statement } from "../sqlite.ts";
import type { CustodyBinding } from "./custody-dispatch.ts";
import type { Persistence, Snapshot, Slot, Transaction } from "./persistence.ts";
import { clockDecision, verifiedWindowHead, type Pins, type Head } from "./recording.ts";
import { recordingStore, type RecordingStore } from "./coordinator.ts";
export type { RecordingStore, Witness } from "./coordinator.ts";
const schema = `
  CREATE TABLE election (
    id INTEGER PRIMARY KEY CHECK(id=1), definition TEXT NOT NULL, code TEXT NOT NULL,
    high INTEGER NOT NULL CHECK(high >= 0)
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

function sqlite(
  db: DatabaseSync,
  window: Awaited<ReturnType<typeof verifiedWindowHead>>["window"],
  nowSeconds: () => number,
): Persistence {
  // Manual test elections never read the clock. A scheduled store requires
  // the durable column even on reopen, never a fresh in-memory default.
  const clock = window && statement<{ high: number }>(db, "SELECT high FROM election WHERE id=1");
  function high(): number {
    const row = clock?.get();
    if (!row || !Number.isSafeInteger(row.high) || row.high < 0) throw Error("damaged-history");
    return row.high;
  }
  const observeWindow: Transaction["observeWindow"] = async (action, occupied) => {
    if (!window) return true;
    const prior = high();
    const decision = await clockDecision(window, prior, nowSeconds(), action, occupied);
    if (decision.high !== prior) {
      const result = db.prepare("UPDATE election SET high=? WHERE id=1").run(decision.high);
      if (result.changes !== 1) throw Error("damaged-history");
    }
    return decision.allowed;
  };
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
    observeWindow,
    async reserve(position, payload, credential) {
      if (!(await observeWindow("reserve", false))) return false;
      db.prepare("INSERT INTO slots(position,payload,credential) VALUES(?,?,?)").run(
        position,
        payload,
        credential,
      );
      return true;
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
      if (!(await observeWindow("freeze", false))) return false;
      db.prepare("INSERT INTO frozen VALUES(1,?,?)").run(head.size, head.root);
      return true;
    },
    async journal(stage) {
      return journal.get(stage);
    },
    async save(stage, request, response) {
      db.prepare("INSERT INTO journal VALUES(1,?,?,?)").run(stage, request, response);
    },
  };
  return {
    atomic: (fn, retainClock) =>
      atomic(db, async () => {
        if (!window || !retainClock) return fn(tx);
        // Check the independent floor under BEGIN IMMEDIATE. Retain any
        // advance before committing the primary, including policy refusals.
        const prior = high();
        await retainClock(prior, prior);
        const value = await fn(tx);
        const final = high();
        if (final < prior) throw Error("damaged-history");
        if (final > prior) await retainClock(prior, final);
        return value;
      }),
    close: () => db.close(),
  };
}

/** Creation is explicit and exclusive. Reopening cannot silently create a
 * new election on file loss. The caller supplies both trusted pins.
 * Override nowSeconds only in tests. The signed history fixes the schedule. */
export async function openRecordingStore(
  path: string,
  trusted: Pins,
  initial?: Uint8Array,
  nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
  custody?: CustodyBinding,
): Promise<RecordingStore> {
  const binding = custody === undefined ? undefined : { ...custody };
  const pins = { ...trusted };
  if (initial && initial.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
  const history = initial ? Buffer.from(initial) : undefined;
  const first = history ? await verifiedWindowHead(pins, history) : undefined;
  closeSync(openSync(path, first ? "wx" : "r+", 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON",
    );
    if (first && history)
      await atomic(db, async () => {
        db.exec(schema);
        db.prepare("INSERT INTO election VALUES(1,?,?,0)").run(pins.definition, pins.election);
        db.prepare("INSERT INTO history VALUES(?,?,?)").run(first.size, first.root, history);
      });
    if (
      !db
        .prepare("SELECT 1 FROM election WHERE id=1 AND definition=? AND code=?")
        .get(pins.definition, pins.election)
    )
      throw Error("wrong-election");
    let checked = first;
    if (!checked) {
      const opening = statement<Snapshot>(db, "SELECT * FROM history ORDER BY size LIMIT 1").get();
      if (!opening) throw Error("missing-history");
      checked = await verifiedWindowHead(pins, Buffer.from(opening.history));
      if (checked.size !== opening.size || checked.root !== opening.root)
        throw Error("damaged-history");
    }
    const primary = sqlite(db, checked.window, nowSeconds);
    const scheduled = checked.window !== null;
    const result = recordingStore(pins, primary, scheduled);
    if (!first) await result.head();
    return binding ? recordingStore(pins, primary, scheduled, binding) : result;
  } catch (error) {
    db.close();
    throw error;
  }
}
