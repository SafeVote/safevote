// Single SQLite database per synthetic election. Checkpoint signers never
// run inside a transaction. A committed reservation survives their failure.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { closeSync, lstatSync, openSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statement } from "../sqlite.ts";
import {
  checkCustodyId,
  checkCustodyStartup,
  checkGuardedTip,
  readInstallation,
  authorizeWindow,
  type ActivationPin,
  initialCustodyId,
  type CustodyBinding,
} from "./custody-dispatch.ts";
import {
  closeStages,
  emptyClosePrimary,
  requestLimit,
  responseLimit,
  type ClosePair,
  type CloseStage,
  type ClosePrimary,
} from "./close-custody.ts";
import { copyCustody, guardFreeze, type CustodyState } from "./reservation-custody.ts";
import { recoverClock, type ClockReview, type ClockRepair } from "./recover-clock.ts";
import { recoverAcknowledgment } from "./recover-ack.ts";
import { inspectPrimary } from "./sqlite-snapshot.ts";
import type { PrefixStore } from "./prefix.ts";
import type { CloseBinding, Persistence, Snapshot, Slot, Transaction } from "./persistence.ts";
import {
  activeHead,
  type ActiveSchedule,
  clockDecision,
  verifiedWindowHead,
  verifyOpenStoreHead,
  type Pins,
  type Head,
} from "./recording.ts";
import {
  openTallyRecorder,
  recordingStore,
  type OpenRecordingStore,
  type RecordingStore,
} from "./coordinator.ts";
export type { OpenRecordingStore, RecordingStore, Witness } from "./coordinator.ts";
const schema = `
  CREATE TABLE election (
    id INTEGER PRIMARY KEY CHECK(id=1), definition TEXT NOT NULL, code TEXT NOT NULL,
    high INTEGER NOT NULL CHECK(high >= 0), custody_id TEXT NOT NULL,
    activation_size INTEGER, activation_digest TEXT,
    CHECK ((activation_size IS NULL AND activation_digest IS NULL) OR
           (activation_size IS NOT NULL AND activation_digest IS NOT NULL AND custody_id!='ordinary'
            AND activation_size BETWEEN 2 AND 256 AND length(activation_digest)=64))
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
  CREATE TABLE close_binding (
    id INTEGER PRIMARY KEY CHECK(id=1) REFERENCES election(id),
    ledger_id TEXT, reservation_id TEXT, definition TEXT, code TEXT,
    size INTEGER, root TEXT, history_digest TEXT
  ) STRICT;
  CREATE UNIQUE INDEX one_pending ON slots((1)) WHERE note IS NULL;
  PRAGMA user_version=2;
`;
// DatabaseSync cannot wait for a second connection on the same event loop
// while an async transaction is yielding. Queue only the short storage calls.
// BEGIN IMMEDIATE also serializes writers from other processes.
let next: Promise<void> = Promise.resolve();
function atomic<T>(db: DatabaseSync, action: () => Promise<T>, check?: () => void): Promise<T> {
  const result = next.then(async () => {
    db.exec("BEGIN IMMEDIATE");
    try {
      check?.();
      const value = await action();
      check?.();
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

// An unmarked database might already have used custody. Writable open
// never assigns it a mode. Check the singleton again inside each lock.
function electionGuard(db: DatabaseSync, pins: Pins, binding?: CustodyBinding) {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('election') WHERE name='custody_id'").get())
    throw Error("custody-mismatch");
  const version = statement<{ user_version: number }>(db, "PRAGMA user_version");
  // A v1 recorder keeps its prior operations. Never provision a missing
  // binding table or infer the version from the presence of a frozen row.
  const opened = version.get()?.user_version;
  const hasClose = db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='close_binding'",
  );
  if ((opened !== 1 && opened !== 2) || (opened === 2) !== !!hasClose.get())
    throw Error("custody-mismatch");
  // Provisioning replaces all seven NULLs at once. A partial restore is
  // never usable, and an ordinary marker cannot override a surviving pin.
  const singleton =
    opened === 2 &&
    db.prepare(`SELECT 1 FROM close_binding WHERE id=1 AND (SELECT count(*) FROM close_binding)=1
      AND ((ledger_id,reservation_id,definition,code,size,root,history_digest)
        IS (NULL,NULL,NULL,NULL,NULL,NULL,NULL)
        OR (? AND ledger_id IS NOT NULL AND reservation_id IS NOT NULL
          AND definition IS NOT NULL AND code IS NOT NULL AND size IS NOT NULL
          AND root IS NOT NULL AND history_digest IS NOT NULL))`);
  const election = statement<{ marker: unknown }>(
    db,
    `
    SELECT CASE WHEN typeof(custody_id)='text' AND length(CAST(custody_id AS BLOB)) IN (8,64)
      AND instr(custody_id,char(0))=0 THEN custody_id END AS marker
    FROM election WHERE id=1 AND definition=? AND code=? AND (SELECT count(*) FROM election)=1
  `,
  );
  function check() {
    if (
      version.get()?.user_version !== opened ||
      (opened === 2) !== !!hasClose.get() ||
      (singleton && !singleton.get(binding ? 1 : 0))
    )
      throw Error("custody-mismatch");
    const row = election.get(pins.definition, pins.election);
    if (!row) throw Error("wrong-election");
    checkCustodyId(row.marker, binding);
  }
  return { check, supportsClose: opened === 2 };
}

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

function same(a: ClosePair | null, b: ClosePair | null) {
  return a && b ? a.request.equals(b.request) && a.response.equals(b.response) : a === b;
}

// These capabilities exist only on a new guarded recorder. All calls run
// under the same queued BEGIN IMMEDIATE as intake and the retained clock.
function closeAccess(
  db: DatabaseSync,
  custody: CustodyBinding,
  check: () => void,
  cutoff: () => boolean,
): Pick<Transaction, "bindClose" | "closeRows" | "saveClose"> {
  const columns = "(ledger_id,reservation_id,definition,code,size,root,history_digest)";
  const pinned = db.prepare(
    `SELECT 1 FROM close_binding WHERE id=1 AND ${columns} IS (?,?,?,?,?,?,?)`,
  );
  const install = db.prepare(`UPDATE close_binding SET ${columns}=(?,?,?,?,?,?,?) WHERE id=1
    AND ${columns} IS (NULL,NULL,NULL,NULL,NULL,NULL,NULL) AND NOT EXISTS(SELECT 1 FROM journal)`);
  const tip = statement<{ history: Uint8Array }>(
    db,
    `SELECT h.history FROM history h
    JOIN frozen f ON f.id=1 AND f.size=h.size AND f.root=h.root
    WHERE h.size=(SELECT max(size) FROM history) AND h.size=? AND h.root=?
      AND typeof(h.history)='blob' AND length(h.history) BETWEEN 1 AND 16777216
      AND (SELECT count(*) FROM frozen)=1 AND NOT EXISTS(SELECT 1 FROM slots WHERE note IS NULL)`,
  );
  function boundary(b: CloseBinding) {
    match(db.isTransaction);
    check();
    const { id, reservationId, pins, head, historyDigest } = b;
    match(cutoff() && custody.authority.id === reservationId && /^[0-9a-f]{64}$/.test(id));
    guardFreeze(custody.authority.snapshot(), pins, custody.writer, head, "frozen");
    const saved = custody.authority.closeBinding?.();
    match(
      !!saved &&
        saved.binding.id === id &&
        saved.binding.reservationId === reservationId &&
        saved.binding.historyDigest === historyDigest &&
        saved.binding.pins.definition === pins.definition &&
        saved.binding.pins.election === pins.election &&
        saved.binding.head.size === head.size &&
        saved.binding.head.root === head.root,
    );
    const row = tip.get(head.size, head.root);
    match(!!row && createHash("sha256").update(row.history).digest("hex") === historyDigest);
    return {
      fields: [
        id,
        reservationId,
        pins.definition,
        pins.election,
        head.size,
        head.root,
        historyDigest,
      ],
      acknowledged: saved.acknowledged,
    };
  }

  // The v2 journal already fits a full guardian packet or count batch.
  // Apply each stage's tighter limits in SQLite before transferring bytes.
  // Check the complete append order, including both distinct witnesses.
  const count = statement<{ n: number }>(db, "SELECT count(*) AS n FROM journal");
  const bounds = closeStages.flatMap((stage) => [stage, requestLimit(stage), responseLimit(stage)]);
  const allowed = closeStages
    .map(() => "(stage=? AND length(request) BETWEEN 1 AND ? AND length(response) BETWEEN 1 AND ?)")
    .join(" OR ");
  const rows = statement<{ stage: CloseStage; request: Uint8Array; response: Uint8Array }>(
    db,
    `SELECT stage,request,response FROM journal
       WHERE election=1 AND typeof(request)='blob' AND typeof(response)='blob'
         AND (stage<>'freeze' OR response=x'01') AND (${allowed})
       ORDER BY rowid`,
  );
  function read(b: CloseBinding, writing = false): ClosePrimary {
    const { fields, acknowledged } = boundary(b);
    match((!writing || acknowledged) && !!pinned.get(...fields));
    const n = count.get()?.n;
    match(n !== undefined && n <= closeStages.length);
    const found = rows.all(...bounds);
    match(found.length === n);
    const result = emptyClosePrimary();
    for (const [i, { stage, request, response }] of found.entries()) {
      match(stage === closeStages[i]);
      // node:sqlite copies each BLOB into a fresh byte array. Reuse that
      // range to avoid copying the guardian and count packets on every read.
      result[stage] = {
        request: Buffer.from(request.buffer, request.byteOffset, request.byteLength),
        response: Buffer.from(response.buffer, response.byteOffset, response.byteLength),
      };
    }
    return result;
  }
  return {
    async bindClose(binding) {
      const { fields, acknowledged } = boundary(binding);
      const fresh = !pinned.get(...fields);
      if (fresh) match(!acknowledged && install.run(...fields).changes === 1);
      const saved = read(binding);
      match(!fresh || !saved.freeze);
    },
    async closeRows(binding) {
      return read(binding);
    },
    async saveClose(binding, stage, pair) {
      const expected = read(binding, true);
      const nextStage = closeStages.find((name) => !expected[name]);
      match(nextStage !== undefined && stage === nextStage);
      const { request, response } = pair;
      match(Buffer.isBuffer(request) && Buffer.isBuffer(response));
      match(request.length > 0 && request.length <= requestLimit(stage));
      match(response.length > 0 && response.length <= responseLimit(stage));
      match(stage !== "freeze" || response[0] === 1);
      match(
        db.prepare("INSERT INTO journal VALUES(1,?,?,?)").run(stage, request, response).changes ===
          1,
      );
      expected[stage] = pair;
      const saved = read(binding, true);
      match(closeStages.every((name) => same(expected[name], saved[name])));
    },
  };
}

function sqlite(
  db: DatabaseSync,
  window: Awaited<ReturnType<typeof verifiedWindowHead>>["window"],
  nowSeconds: () => number,
  { check, supportsClose }: ReturnType<typeof electionGuard>,
  custody?: CustodyBinding,
): Persistence {
  const guarded = custody !== undefined;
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
    ...(custody && supportsClose
      ? closeAccess(db, custody, check, () => !window || high() >= window.closes)
      : {}),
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
    async slotAt(position) {
      return statement<Slot>(db, "SELECT * FROM slots WHERE position=?").get(position);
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
    async freezeGuarded(head) {
      // The separate clock observation must already have committed. Never
      // sample again while completing an interrupted freeze at this tip.
      if (!guarded) throw Error("custody-unsupported");
      check();
      const tip = latest.get();
      if (!tip || tip.size !== head.size || tip.root !== head.root) throw Error("stale-head");
      if (pending.get()) throw Error("recording-pending");
      if (window && high() < window.closes) throw Error("still-open");
      if (frozen.get()) throw Error("custody-mismatch");
      db.prepare("INSERT INTO frozen VALUES(1,?,?)").run(head.size, head.root);
      const saved = frozen.get();
      if (!saved || saved.size !== head.size || saved.root !== head.root)
        throw Error("damaged-history");
    },
    async freeze(head) {
      if (guarded) throw Error("custody-unsupported");
      if (!(await observeWindow("freeze", false))) return false;
      db.prepare("INSERT INTO frozen VALUES(1,?,?)").run(head.size, head.root);
      return true;
    },
    async journal(stage) {
      return journal.get(stage);
    },
    async save(stage, request, response) {
      if (guarded) throw Error("custody-unsupported");
      db.prepare("INSERT INTO journal VALUES(1,?,?,?)").run(stage, request, response);
    },
  };
  return {
    atomic: (fn, retainClock) =>
      atomic(
        db,
        async () => {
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
        },
        check,
      ),
    close: () => db.close(),
  };
}

function sqliteActivation(db: DatabaseSync): ActivationPin | undefined {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('election') WHERE name='activation_size'").get())
    return undefined;
  const row = statement<{ size: number | null; digest: string | null }>(
    db,
    "SELECT activation_size AS size,activation_digest AS digest FROM election WHERE id=1",
  ).get();
  if (!row) throw Error("damaged-history");
  if (row.size === null && row.digest === null) return undefined;
  if (row.size === null || row.digest === null) throw Error("schedule-mismatch");
  return { size: row.size, digest: row.digest };
}

/** Stopped, guarded SQLite rehearsal. The expected digest identifies the
 * witnessed installed packet. Hours are derived exclusively by Lean. */
export async function activateSQLiteWindow(
  path: string,
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: ActivationPin,
): Promise<void> {
  const pin = { ...expected },
    pins = { ...trusted },
    binding = { ...custody };
  await stoppedPrimary(path, pins, binding, binding.authority.id, async (db, guard, { high }) => {
    if (typeof high !== "number") throw Error("damaged-history");
    const primary = sqlite(
      db,
      null,
      () => {
        throw Error("custody-unsupported");
      },
      guard,
      binding,
    );
    await primary.atomic(async (tx) => {
      if (
        !db
          .prepare("SELECT 1 FROM pragma_table_info('election') WHERE name='activation_digest'")
          .get()
      )
        throw Error("schedule-schema");
      const marker = sqliteActivation(db);
      if (marker && (marker.digest !== pin.digest || marker.size !== pin.size))
        throw Error("schedule-mismatch");
      await authorizeWindow(pins, binding, prefix, tx, high, pin);
      if (
        !marker &&
        db
          .prepare(
            "UPDATE election SET activation_size=?,activation_digest=? WHERE id=1 AND activation_size IS NULL AND activation_digest IS NULL AND high=?",
          )
          .run(pin.size, pin.digest, high).changes !== 1
      )
        throw Error("schedule-mismatch");
    });
  });
}

/** Creation is explicit and exclusive. Reopening cannot silently create a
 * new election on file loss. The caller supplies both trusted pins.
 * Override nowSeconds only in tests. The signed history fixes the schedule. */
export async function openRecordingStore(
  path: string,
  trusted: Pins,
  initial?: Uint8Array,
  nowSeconds?: () => number,
  custody?: CustodyBinding,
): Promise<RecordingStore> {
  return openDatabase(
    path,
    trusted,
    initial,
    verifiedWindowHead,
    recordingStore,
    nowSeconds,
    custody,
  );
}

/** Open a manual test election using its signed opening and the unguarded database marker. */
export function openTallyStore(
  path: string,
  pins: Pins,
  initial?: Uint8Array,
): Promise<OpenRecordingStore> {
  return openDatabase(
    path,
    pins,
    initial,
    async (trusted, history) => ({
      ...(await verifyOpenStoreHead(trusted, history)),
      window: null,
    }),
    openTallyRecorder,
  );
}

async function openDatabase<T extends Pick<RecordingStore, "head">>(
  path: string,
  trusted: Pins,
  initial: Uint8Array | undefined,
  verifyOpening: typeof verifiedWindowHead,
  recorder: (...args: Parameters<typeof recordingStore>) => T,
  nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
  custody?: CustodyBinding,
): Promise<T> {
  const binding = custody === undefined ? undefined : { ...custody };
  const pins = { ...trusted };
  if (initial && initial.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
  const history = initial ? Buffer.from(initial) : undefined;
  const first = history ? await verifyOpening(pins, history) : undefined;
  const marker = first && initialCustodyId(pins, first, binding);
  closeSync(openSync(path, first ? "wx" : "r+", 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON");
    if (first && history && marker !== undefined) {
      db.exec("PRAGMA journal_mode=WAL");
      await atomic(db, async () => {
        db.exec(schema);
        db.prepare(
          "INSERT INTO election(id,definition,code,high,custody_id) VALUES(1,?,?,0,?)",
        ).run(pins.definition, pins.election, marker);
        db.exec("INSERT INTO close_binding(id) VALUES(1)");
        db.prepare("INSERT INTO history VALUES(?,?,?)").run(first.size, first.root, history);
      });
    }
    const guard = electionGuard(db, pins, binding);
    guard.check();
    let checked = first;
    if (!checked) {
      const opening = await atomic(
        db,
        async () => statement<Snapshot>(db, "SELECT * FROM history ORDER BY size LIMIT 1").get(),
        guard.check,
      );
      if (!opening) throw Error("missing-history");
      checked = await verifyOpening(pins, Buffer.from(opening.history));
      if (checked.size !== opening.size || checked.root !== opening.root)
        throw Error("damaged-history");
    }
    const activePin = sqliteActivation(db);
    if (activePin && !binding) throw Error("custody-mismatch");
    let active: ActiveSchedule | undefined;
    const originalGuard = guard.check;
    const scopedGuard = {
      ...guard,
      check() {
        originalGuard();
        const fresh = sqliteActivation(db);
        if (fresh?.size !== activePin?.size || fresh?.digest !== activePin?.digest)
          throw Error("schedule-mismatch");
      },
    };
    if (activePin) {
      const original = sqlite(db, checked.window, nowSeconds, scopedGuard, binding);
      active = await original.atomic((tx) => readInstallation(pins, tx, activePin));
      if (checked.window?.opens !== active.opens || checked.window.closes !== active.oldCloses)
        throw Error("schedule-mismatch");
    }
    const primary = sqlite(db, active ?? checked.window, nowSeconds, scopedGuard, binding);
    const result = recorder(pins, primary, checked.window !== null, binding, active);
    if (binding) {
      const installed = active;
      await primary.atomic(async (tx) => {
        await checkCustodyStartup(pins, tx, binding);
        if (!first) {
          const tip = await tx.latest();
          if (installed) {
            const verified = await activeHead(pins, installed, Buffer.from(tip.history));
            if (verified.size !== tip.size || verified.root !== tip.root)
              throw Error("schedule-mismatch");
          } else await checkGuardedTip(pins, tx, tip, binding);
        }
      });
    } else if (!first) await result.head();
    return result;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Explicit recovery for a stopped guarded recorder. Never expose a recorder
 * that skipped the normal startup comparison, or reopen a missing primary.
 * The only writes are to the independently owned prefix and authority. */
export async function recoverSQLiteAcknowledgment(
  path: string,
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: CustodyState,
): Promise<void> {
  const pins = { ...trusted };
  const binding = { ...custody };
  const id = binding.authority.id;
  const prior = copyCustody(expected);
  await stoppedPrimary(path, pins, binding, id, async (db, guard, { first, high }) => {
    const opening = await verifiedWindowHead(pins, first.history);
    match(opening.size === first.size && opening.root === first.root);
    if (opening.window) {
      if (typeof high !== "number" || high < opening.window.opens || !prefix.retainClock)
        throw Error("stale-prefix");
    } else if (high !== 0 || prefix.retainClock) throw Error("stale-prefix");
    const primary = sqlite(
      db,
      opening.window,
      () => {
        throw Error("custody-unsupported");
      },
      guard,
      binding,
    );
    const marker = sqliteActivation(db);
    const installed = marker && (await primary.atomic((tx) => readInstallation(pins, tx, marker)));
    await recoverAcknowledgment(primary, pins, binding, prefix, prior, installed);
  });
}

function recoverySecond() {
  return Math.floor(Date.now() / 1000);
}

export function recoverSQLiteClock(
  path: string,
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: ClockRepair | ClockReview,
): Promise<void> {
  return recoverClock(
    trusted,
    custody,
    prefix,
    expected,
    (pins, binding, window, installation, run) =>
      stoppedPrimary(path, pins, binding, binding.authority.id, async (db, guard) => {
        match(
          guard.supportsClose &&
            !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger'").get(),
        );
        const original = sqlite(db, window, recoverySecond, guard, binding);
        const installed = await original.atomic((tx) => installation(tx, sqliteActivation(db)));
        const primary = installed
          ? sqlite(db, installed, recoverySecond, guard, binding)
          : original;
        const clock = statement<{ high: number }>(db, "SELECT high FROM election WHERE id=1");
        const slots = statement<Slot>(db, "SELECT * FROM slots WHERE position=?");
        await primary.atomic((tx) =>
          run({
            installed,
            tx,
            high: async () => {
              const row = clock.get();
              match(!!row && Number.isSafeInteger(row.high) && row.high >= 0);
              return row.high;
            },
            slot: async (position) => slots.get(position),
          }),
        );
      }),
  );
}

async function stoppedPrimary(
  path: string,
  pins: Pins,
  binding: CustodyBinding,
  id: string,
  work: (
    db: DatabaseSync,
    guard: ReturnType<typeof electionGuard>,
    inspected: ReturnType<typeof inspectPrimary>,
  ) => Promise<void>,
): Promise<void> {
  match(!!path && path !== ":memory:" && !/^file:/i.test(path));
  const url = pathToFileURL(path);
  const name = fileURLToPath(url);
  const file = lstatSync(name, { bigint: true });
  function checkFile() {
    const current = lstatSync(name, { bigint: true });
    match(
      current.isFile() &&
        current.dev === file.dev &&
        current.ino === file.ino &&
        current.nlink === 1n &&
        !(current.mode & 0o077n),
    );
  }
  checkFile();
  const db = new DatabaseSync(url.href + "?mode=rw");
  try {
    db.exec(
      "PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON",
    );
    const guard = electionGuard(db, pins, binding);
    // No primary writes are allowed between the bounded physical inspection
    // and the later locked evidence checks, even while Lean runs elsewhere.
    const version = statement<{ data_version: number }>(db, "PRAGMA data_version");
    const revision = version.get()?.data_version;
    function check() {
      checkFile();
      guard.check();
      checkCustodyId(id, binding);
      match(revision !== undefined && version.get()?.data_version === revision);
    }
    const inspected = await atomic(
      db,
      async () => {
        const rows = inspectPrimary(db, pins);
        match(!rows.frozen && !rows.stages.length);
        match(
          !guard.supportsClose ||
            !db.prepare("SELECT 1 FROM close_binding WHERE ledger_id IS NOT NULL").get(),
        );
        match(
          rows.histories === rows.slots.length + 1 &&
            rows.latest.size === rows.first.size + rows.slots.length,
        );
        match(rows.slots.every((s, i) => !s.pending && s.position === rows.first.size + i));
        return rows;
      },
      check,
    );
    await work(db, { ...guard, check }, inspected);
  } finally {
    db.close();
  }
}
