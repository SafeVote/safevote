// Single SQLite database per synthetic election. Checkpoint signers never
// run inside a transaction. A committed reservation survives their failure.
import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync } from "node:fs";
import { statement } from "../sqlite.ts";
import {
  checkRecording,
  checkReissue,
  proposeReissue,
  type Reissued,
  propose,
  verifyHead,
  type Pins,
  type Head,
  type Recording,
} from "./recording.ts";

export type Witness = (checkpoint: Buffer) => Promise<Uint8Array>;
export interface RecordingStore {
  head(): Promise<Head & { history: Buffer }>;
  /** Stop new reservations at the exact verified head, even after restart. */
  freeze(expected: Head): Promise<Head & { history: Buffer }>;
  record(expected: Head, submission: Uint8Array, witness: Witness): Promise<Recording>;
  reissue(
    expected: Head,
    body: Uint8Array,
    credential: Uint8Array,
    witness: Witness,
  ): Promise<Reissued>;
  resume(witness: Witness): Promise<Recording | Reissued | undefined>;
  close(): void;
}
type Snapshot = Head & { history: Uint8Array };
type Slot = {
  position: number;
  payload: Uint8Array;
  credential: Uint8Array;
  note: Uint8Array | null;
};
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
  const existing = statement<Slot>(db, "SELECT * FROM slots WHERE payload=? AND credential=?");
  const pending = statement<Slot>(db, "SELECT * FROM slots WHERE note IS NULL");
  const frozen = statement<Head>(db, "SELECT size, root FROM frozen WHERE id=1");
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
  // Verify outside the write transaction. The same lock protects the
  // head comparison, reservation check and permanent freeze.
  async function freeze(expected: Head) {
    const target = { size: expected.size, root: expected.root };
    const checked = await head();
    if (!same(checked, target)) throw Error("stale-head");
    return atomic(db, () => {
      const row = current();
      if (!same(row, checked) || !checked.history.equals(row.history)) throw Error("stale-head");
      if (pending.get()) throw Error("recording-pending");
      const prior = frozen.get();
      if (prior) {
        if (!same(prior, checked)) throw Error("damaged-history");
      } else db.prepare("INSERT INTO frozen VALUES(1,?,?)").run(checked.size, checked.root);
      return checked;
    });
  }
  // Empty credential denotes a ballot. A reissue is identified by both
  // its signed body and its nonempty credential. Both compete for one slot.
  function validate(history: Buffer, payload: Buffer, credential: Buffer, note: Buffer) {
    return credential.length
      ? checkReissue(pins, history, payload, credential, note)
      : checkRecording(pins, history, payload, note);
  }
  // Re-check the original signed extension even after later appends. An
  // identical retry returns the first witnessed bytes, never a new signature.
  async function replay(row: Slot): Promise<Recording | Reissued> {
    const before = at.get(row.position);
    const after = at.get(row.position + 1);
    if (!before || !after || !row.note) throw Error("damaged-history");
    const result = await validate(
      Buffer.from(before.history),
      Buffer.from(row.payload),
      Buffer.from(row.credential),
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
  async function append(
    expected: Head,
    payload: Buffer,
    credential: Buffer,
    witness: Witness,
  ): Promise<Recording | Reissued> {
    // Read the receipt, freeze and head in one snapshot. A commit between
    // separate reads could make an exact retry look like a stale proposal.
    const snapshot = atomic(db, () => {
      const prior = existing.get(payload, credential);
      if (prior?.note) return prior;
      if (frozen.get()) throw Error("recording-frozen");
      const row = current();
      if (!same(expected, row)) throw Error("stale-head");
      return row;
    });
    if ("payload" in snapshot) return replay(snapshot);
    const before = snapshot;
    const history = Buffer.from(before.history);
    const proposal = credential.length
      ? await proposeReissue(pins, history, payload, credential)
      : await propose(pins, history, payload);
    if (proposal.position !== before.size || proposal.root !== before.root)
      throw Error("damaged-history");
    const saved = atomic(db, () => {
      const previous = existing.get(payload, credential);
      if (previous?.note) return previous;
      if (frozen.get()) throw Error("recording-frozen");
      if (!same(before, current())) throw Error("stale-head");
      if (previous) {
        if (previous.position !== before.size) throw Error("damaged-history");
      } else {
        if (pending.get()) throw Error("recording-pending");
        db.prepare("INSERT INTO slots(position,payload,credential) VALUES(?,?,?)").run(
          before.size,
          payload,
          credential,
        );
      }
      return undefined;
    });
    if (saved) return replay(saved);
    const signed = await witness(Buffer.from(proposal.checkpoint));
    if (signed.byteLength > 1024 * 1024) throw Error("limits.exceeded");
    const note = Buffer.from(signed);
    const result = await validate(history, payload, credential, note);
    const matches =
      "tracker" in result
        ? "tracker" in proposal &&
          result.tracker === proposal.tracker &&
          result.revision === proposal.revision
        : "handle" in proposal &&
          result.handle === proposal.handle &&
          result.effect === proposal.effect &&
          result.oldCredential === proposal.oldCredential &&
          result.newCredential === proposal.newCredential;
    if (result.position !== before.size || !matches) throw Error("verifier-failure");
    const winner = atomic(db, () => {
      const row = existing.get(payload, credential);
      if (!row || row.position !== before.size) throw Error("damaged-history");
      if (row.note) return row;
      if (!same(before, current())) throw Error("stale-head");
      db.prepare("INSERT INTO history VALUES(?,?,?)").run(
        before.size + 1,
        result.root,
        result.history,
      );
      const changed = db
        .prepare(
          "UPDATE slots SET note=? WHERE position=? AND payload=? AND credential=? AND note IS NULL",
        )
        .run(note, before.size, payload, credential);
      if (changed.changes !== 1) throw Error("damaged-history");
      return undefined;
    });
    return winner ? replay(winner) : result;
  }
  return {
    head,
    freeze,
    async record(expected, submission, witness) {
      if (submission.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
      const result = await append(expected, Buffer.from(submission), Buffer.alloc(0), witness);
      if (!("tracker" in result)) throw Error("verifier-failure");
      return result;
    },
    async reissue(expected, body, credential, witness) {
      if (
        !body.length ||
        !credential.length ||
        body.length > 1048576 ||
        credential.length > 1048576
      )
        throw Error("limits.exceeded");
      const result = await append(expected, Buffer.from(body), Buffer.from(credential), witness);
      if (!("handle" in result)) throw Error("verifier-failure");
      return result;
    },
    async resume(witness) {
      const row = pending.get();
      if (!row) return undefined;
      const before = at.get(row.position);
      if (!before) throw Error("damaged-history");
      return append(before, Buffer.from(row.payload), Buffer.from(row.credential), witness);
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
