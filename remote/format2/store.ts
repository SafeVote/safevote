// Single SQLite database per synthetic election. Checkpoint signers never
// run inside a transaction. A committed reservation survives their failure.
import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync } from "node:fs";
import { statement } from "../sqlite.ts";
import {
  checkRecording,
  propose,
  verifyHead,
  type Pins,
  type Head,
  type Recording,
} from "./recording.ts";

export type Witness = (checkpoint: Buffer) => Promise<Uint8Array>;
export interface RecordingStore {
  head(): Promise<Head & { history: Buffer }>;
  record(expected: Head, submission: Uint8Array, witness: Witness): Promise<Recording>;
  resume(witness: Witness): Promise<Recording | undefined>;
  close(): void;
}
type Snapshot = Head & { history: Uint8Array };
type Slot = { position: number; ballot: Uint8Array; note: Uint8Array | null };
const schema = `
  CREATE TABLE election (
    id INTEGER PRIMARY KEY CHECK(id=1), definition TEXT NOT NULL, code TEXT NOT NULL
  ) STRICT;
  CREATE TABLE history (
    size INTEGER PRIMARY KEY, root TEXT NOT NULL, history BLOB NOT NULL
  ) STRICT;
  CREATE TABLE slots (
    position INTEGER PRIMARY KEY REFERENCES history(size),
    ballot BLOB NOT NULL UNIQUE, note BLOB
  ) STRICT;
  CREATE UNIQUE INDEX one_pending ON slots((1)) WHERE note IS NULL;
`;
function atomic<T>(db: DatabaseSync, action: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const answer = action();
    db.exec("COMMIT");
    return answer;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
function same(a: Head, b: Head): boolean {
  return a.size === b.size && a.root === b.root;
}

function store(db: DatabaseSync, pins: Pins): RecordingStore {
  const latest = statement<Snapshot>(db, "SELECT * FROM history ORDER BY size DESC LIMIT 1");
  const at = statement<Snapshot>(db, "SELECT * FROM history WHERE size=?");
  const existing = statement<Slot>(db, "SELECT * FROM slots WHERE ballot=?");
  const pending = statement<Slot>(db, "SELECT * FROM slots WHERE note IS NULL");
  const current = () => {
    const row = latest.get();
    if (!row) throw Error("missing-history");
    return row;
  };
  async function head() {
    const row = current();
    const history = Buffer.from(row.history);
    const checked = await verifyHead(pins, history);
    if (!same(checked, row)) throw Error("damaged-history");
    return { ...checked, history };
  }
  // Re-check the original signed extension even after later appends. An
  // identical retry returns the first witnessed bytes, never a new signature.
  async function replay(row: Slot): Promise<Recording> {
    const before = at.get(row.position);
    const after = at.get(row.position + 1);
    if (!before || !after || !row.note) throw Error("damaged-history");
    const result = await checkRecording(
      pins,
      Buffer.from(before.history),
      Buffer.from(row.ballot),
      Buffer.from(row.note),
    );
    if (
      result.position !== row.position ||
      result.root !== after.root ||
      !result.history.equals(after.history)
    )
      throw Error("damaged-history");
    return result;
  }
  async function record(
    expected: Head,
    submission: Uint8Array,
    witness: Witness,
  ): Promise<Recording> {
    if (submission.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
    const ballot = Buffer.from(submission);
    const prior = existing.get(ballot);
    if (prior?.note) return replay(prior);
    const before = current();
    if (!same(expected, before)) throw Error("stale-head");
    const history = Buffer.from(before.history);
    const proposal = await propose(pins, history, ballot);
    if (proposal.position !== before.size || proposal.root !== before.root)
      throw Error("damaged-history");
    const saved = atomic(db, () => {
      const previous = existing.get(ballot);
      if (previous?.note) return previous;
      if (!same(before, current())) throw Error("stale-head");
      if (previous) {
        if (previous.position !== before.size) throw Error("damaged-history");
      } else {
        if (pending.get()) throw Error("recording-pending");
        db.prepare("INSERT INTO slots(position,ballot) VALUES(?,?)").run(before.size, ballot);
      }
      return undefined;
    });
    if (saved) return replay(saved);
    const signed = await witness(Buffer.from(proposal.checkpoint));
    if (signed.byteLength > 1024 * 1024) throw Error("limits.exceeded");
    const note = Buffer.from(signed);
    const result = await checkRecording(pins, history, ballot, note);
    if (
      result.position !== before.size ||
      result.tracker !== proposal.tracker ||
      result.revision !== proposal.revision
    )
      throw Error("verifier-failure");
    const winner = atomic(db, () => {
      const row = existing.get(ballot);
      if (!row || row.position !== before.size) throw Error("damaged-history");
      if (row.note) return row;
      if (!same(before, current())) throw Error("stale-head");
      db.prepare("INSERT INTO history VALUES(?,?,?)").run(
        before.size + 1,
        result.root,
        result.history,
      );
      const changed = db
        .prepare("UPDATE slots SET note=? WHERE position=? AND ballot=? AND note IS NULL")
        .run(note, before.size, ballot);
      if (changed.changes !== 1) throw Error("damaged-history");
      return undefined;
    });
    return winner ? replay(winner) : result;
  }
  return {
    head,
    record,
    async resume(witness) {
      const row = pending.get();
      if (!row) return undefined;
      const before = at.get(row.position);
      if (!before) throw Error("damaged-history");
      return record(before, row.ballot, witness);
    },
    close: () => db.close(),
  };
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
      atomic(db, () => {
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
    const result = store(db, pins);
    if (!first) await result.head();
    return result;
  } catch (error) {
    db.close();
    throw error;
  }
}
