// A separate, append-only copy of witnessed public SVA1 histories. The caller
// keeps the pins and supplies independent custody. Replacing every copy with
// an older valid chain cannot be detected by a freshly started process.
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { statement } from "../sqlite.ts";
import type { RetainedSnapshot } from "./recovery-snapshot.ts";
import { stoppedSQLite } from "./stopped-sqlite.ts";
import { decodeDelta, deltaLimit, encodeDelta, historyLimit } from "./prefix-delta.ts";
import {
  takeRecordingLink,
  verifyAdmissionPrefix,
  verifiedWindowHead,
  type ActiveSchedule,
  type Head,
  type Pins,
} from "./recording.ts";

type Prefix = Head & { history: Buffer };
type Stored = Prefix & { stored: Uint8Array };
type Tip = Stored & { frozen: boolean; previous: Stored | undefined };
export interface PrefixStore {
  pinInstallation?(expected: ActiveSchedule): void;
  activeInstallation?(): ActiveSchedule | undefined;
  read(): Promise<Prefix>;
  state(): Promise<Prefix & { frozen: boolean }>;
  /** Recheck all rows of the original stopped open copy in order. */
  reviewOpen?(opening: Buffer, visit: Visit): Promise<RetainedSnapshot>;
  /** Recheck the verified open predecessor synchronously before a signer grant. */
  confirmOpen?(expected: Prefix): void;
  /** Under a primary lock, confirm a frozen tip already verified by state().
   * An external commit requires another state() outside the lock. */
  confirmFrozen?(expected: Prefix): void;
  /** Immediately before an operator acknowledgement, require both exact
   * witnessed packets at consecutive positions in the current open copy. */
  confirmPrevious?(prior: Prefix, latest: Prefix): void;
  freeze(expected: Prefix): Promise<void>;
  retain(history: Buffer): Promise<Head>;
  /** Scheduled polls only. Passing the same value twice compares without advancing. */
  retainClock?(prior: number, next: number, expected?: Prefix): Promise<void>;
  close(): void;
}

const storageLimit = 64 * 1024 * 1024;
const application = 0x53565046; // SVPF
function copy(bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > historyLimit)
    throw Error("limits.exceeded");
  return Buffer.from(bytes);
}
function same(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}

function exact(a: Prefix, b: Prefix) {
  return same(a, b) && Buffer.isBuffer(b.history) && a.history.equals(b.history);
}

// Only the immediately preceding packet can support an interrupted append.
// Do not retain the rest of the chain or confuse a delta with its decoded SVA1.
function predecessor(prior: Tip | undefined, size: number): Stored | undefined {
  if (!prior || prior.size + 1 !== size) return undefined;
  return { size: prior.size, root: prior.root, history: prior.history, stored: prior.stored };
}

/** A smaller diagnostic budget limits new history bytes on this handle only.
 * It cannot raise the hard cap, invalidate prior receipts or prune evidence. */
export function openPrefix(
  path: string,
  pins: Pins,
  opening?: Buffer,
  maxBytes: number = storageLimit,
): Promise<PrefixStore> {
  return connect(path, pins, opening, "write", { maxBytes });
}

// Post-close recovery needs no write permission on either copy.
export async function readPrefix(path: string, pins: Pins): Promise<Prefix> {
  const store = await connect(path, pins, undefined, "read");
  try {
    return await store.read();
  } finally {
    store.close();
  }
}

// A valid history by itself says nothing about the end of voting.
export async function readFrozenPrefix(path: string, pins: Pins): Promise<Prefix> {
  const store = await connect(path, pins, undefined, "read");
  try {
    const { frozen, ...current } = await store.state();
    if (!frozen) throw Error("stale-prefix");
    return current;
  } finally {
    store.close();
  }
}

type Visit = (entry: Prefix) => Promise<void>;

/** Inspect a stopped copy without creating SQLite sidecars or updating the journal.
 * An optional comparison sees each checked packet in order, one copy at a time.
 * The whole chain, clock and freeze are confirmed only when this call returns. */
export function readRetainedSnapshot(
  path: string,
  pins: Pins,
  expectedOpening?: Buffer,
  visit?: Visit,
): Promise<RetainedSnapshot> {
  return connect(path, pins, undefined, "snapshot", { expectedOpening, visit });
}

/** Collect an anchored copy from the running journal without taking the poll
 * lock. A commit during verification makes the caller start a new collection. */
export async function collectLiveHistory(
  path: string,
  pins: Pins,
  expectedOpening: Buffer,
): Promise<Buffer> {
  const snapshot = await connect(path, pins, undefined, "live", { expectedOpening });
  return snapshot.history;
}

function digest(history: Buffer) {
  return createHash("sha256").update(history).digest("hex");
}

function connect(
  path: string,
  pins: Pins,
  opening: undefined,
  mode: "snapshot" | "live",
  options: { expectedOpening: Buffer | undefined; visit?: Visit | undefined },
): Promise<RetainedSnapshot>;
function connect(
  path: string,
  pins: Pins,
  opening: Buffer | undefined,
  mode: "read" | "write",
  options?: { maxBytes: number },
): Promise<PrefixStore>;
async function connect(
  path: string,
  pins: Pins,
  opening: Buffer | undefined,
  mode: "read" | "write" | "snapshot" | "live",
  options: {
    expectedOpening?: Buffer | undefined;
    maxBytes?: number;
    visit?: Visit | undefined;
  } = {},
): Promise<PrefixStore | RetainedSnapshot> {
  const { expectedOpening, maxBytes = storageLimit } = options;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > storageLimit)
    throw Error("limits.exceeded");
  if (!path || path === ":memory:" || /^file:/i.test(path)) throw Error("invalid-prefix");
  const trusted = { definition: pins.definition, election: pins.election };
  const approved = expectedOpening === undefined ? undefined : copy(expectedOpening);
  const initial = opening === undefined ? undefined : copy(opening);
  if (initial && initial.length > maxBytes) throw Error("limits.exceeded");
  const first = initial && (await verifiedWindowHead(trusted, initial));
  const guard = mode === "snapshot" ? stoppedSQLite(path, "invalid-prefix") : undefined;
  const source = guard?.file ?? path;
  const readOnly = mode !== "write";
  const fd = openSync(source, initial ? "wx" : readOnly ? "r" : "r+", 0o600);
  let identity;
  try {
    identity = fstatSync(fd);
  } finally {
    closeSync(fd);
  }
  const { dev, ino } = identity;
  function checkFile() {
    const file = lstatSync(source);
    if (!file.isFile() || file.dev !== dev || file.ino !== ino || file.mode & 0o077)
      throw Error("invalid-prefix");
  }
  checkFile();
  const db = new DatabaseSync(guard?.uri ?? source, { readOnly });
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (initial && first) {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE prefix (
          size INTEGER PRIMARY KEY CHECK(size BETWEEN 1 AND 256),
          root TEXT NOT NULL CHECK(length(CAST(root AS BLOB))=64),
          history BLOB NOT NULL CHECK(length(history) BETWEEN 1 AND ${deltaLimit}),
          previous INTEGER NOT NULL UNIQUE CHECK(previous >= 0 AND previous < size),
          definition TEXT NOT NULL, code TEXT NOT NULL
        ) STRICT;
        PRAGMA application_id=${application};
        PRAGMA user_version=1`);
      if (first.window) {
        db.exec(`CREATE TABLE clock (
          id INTEGER PRIMARY KEY CHECK(id=1), definition TEXT NOT NULL, code TEXT NOT NULL,
          high INTEGER NOT NULL CHECK(high BETWEEN 0 AND 9007199254740991)
        ) STRICT; PRAGMA user_version=5`);
        db.prepare("INSERT INTO clock VALUES(1,?,?,0)").run(trusted.definition, trusted.election);
      }
    }

    // Version zero journals keep full SVA1 bytes on every append. Version
    // one starts with the same literal opening and stores canonical deltas.
    // Never rewrite prior rows or switch interpretations on a live connection.
    const app = statement<{ application_id: number }>(db, "PRAGMA application_id");
    const schema = statement<{ user_version: number }>(db, "PRAGMA user_version");
    // Bit zero selects deltas, bit one requires a freeze marker and bit two
    // requires a clock. Only freeze can change on a live connection.
    const format = (schema.get()?.user_version ?? -1) & ~2;
    if (![0, 1, 5].includes(format) || app.get()?.application_id !== application)
      throw Error("invalid-prefix");
    const scheduled = format === 5;
    const rowLimit = format === 0 ? historyLimit : deltaLimit;
    const fits = db.prepare("SELECT 1 WHERE (SELECT sum(length(history)) FROM prefix) <= ?");

    const insert = db.prepare(
      "INSERT INTO prefix(size,root,history,previous,definition,code) VALUES(?,?,?,?,?,?)",
    );
    const write = (head: Head, history: Buffer, previous: number) => {
      const result = insert.run(
        head.size,
        head.root,
        history,
        previous,
        trusted.definition,
        trusted.election,
      );
      if (result.changes !== 1) throw Error("invalid-prefix");
    };
    if (initial && first) {
      write(first, initial, 0);
      db.exec("COMMIT");
    }

    const matches = db.prepare(
      `SELECT 1 FROM prefix WHERE size=(SELECT max(size) FROM prefix)
        AND size=? AND root=? AND history=? AND definition=? AND code=?`,
    );
    const version = statement<{ data_version: number }>(db, "PRAGMA data_version");
    const next = statement<Head & { history: Uint8Array | null; previous: number; valid: number }>(
      db,
      `SELECT size,root,previous,
        CASE WHEN length(history) BETWEEN 1 AND ${rowLimit} THEN history END AS history,
        definition=? AND code=? AND length(CAST(root AS BLOB))=64 AS valid
        FROM prefix WHERE size>? ORDER BY size LIMIT 1`,
    );
    function revision() {
      if (!db.isOpen) throw Error("prefix-closed");
      checkFile();
      const value = version.get()?.data_version;
      if (
        value === undefined ||
        app.get()?.application_id !== application ||
        ![format, format + 2].includes(schema.get()?.user_version ?? -1)
      )
        throw Error("invalid-prefix");
      return value;
    }
    // The clock can advance without a new history or freeze, including on
    // refusal. Keep its last observed value independently of the tip cache.
    let seenHigh = 0;
    function checkClock() {
      const present = !!db
        .prepare("SELECT 1 FROM sqlite_schema WHERE name='clock' AND type='table'")
        .get();
      if (present !== scheduled) throw Error("invalid-prefix");
      if (!scheduled) return;
      const row = statement<{ high: number }>(
        db,
        `SELECT high FROM clock
        WHERE id=1 AND definition=? AND code=? AND typeof(high)='integer'
        AND high BETWEEN 0 AND 9007199254740991 AND (SELECT count(*) FROM clock)=1`,
      ).get(trusted.definition, trusted.election);
      if (!row || row.high < seenHigh) throw Error("invalid-prefix");
      seenHigh = row.high;
    }
    // The primary election lock is already held. Never wait on a verifier
    // or acquire the primary lock from inside this short SQLite transaction.
    async function retainClock(prior: number, high: number, expected?: Prefix): Promise<void> {
      if (!Number.isSafeInteger(prior) || prior < 0 || !Number.isSafeInteger(high) || high < prior)
        throw Error("stale-prefix");
      if (!db.isOpen) throw Error("prefix-closed");
      db.exec("BEGIN IMMEDIATE");
      try {
        const observedVersion = revision();
        if (
          expected &&
          (!cached ||
            cached.frozen ||
            !exact(cached, expected) ||
            observedVersion !== verifiedVersion ||
            db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger'").get())
        )
          throw Error("stale-prefix");
        checkClock();
        if (prior !== seenHigh) throw Error("stale-prefix");
        if (high !== prior) {
          const changed = db
            .prepare("UPDATE clock SET high=? WHERE id=1 AND high=?")
            .run(high, prior);
          if (changed.changes !== 1) throw Error("stale-prefix");
        }
        db.exec("COMMIT");
        seenHigh = high;
      } catch (error) {
        // SQLITE_FULL can roll back the transaction before reporting failure.
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    // data_version changes on other connections' commits. Verify every link
    // on reopen or external change, one bounded row at a time, with no SQLite
    // transaction held while Lean runs. The last observed tip must survive.
    let cached: Tip | undefined;
    let verifiedVersion: number | undefined;
    let installed: ActiveSchedule | undefined;
    async function tip(): Promise<Tip> {
      for (;;) {
        const start = revision();
        const known = cached;
        if (known && verifiedVersion === start) return known;
        if (!fits.get(storageLimit)) throw Error("invalid-prefix");
        let prior: Tip | undefined;
        let found = !known;
        const required = installed;
        let foundInstallation = !required;
        for (;;) {
          const row = next.get(
            trusted.definition,
            trusted.election,
            prior?.size ?? Number.MIN_SAFE_INTEGER,
          );
          if (!row) break;
          if (
            row.valid !== 1 ||
            row.previous !== (prior?.size ?? 0) ||
            row.size < 1 ||
            row.size > 256 ||
            !(row.history instanceof Uint8Array)
          )
            throw Error("invalid-prefix");
          const history = decodeDelta(format !== 0 ? prior?.history : undefined, row.history);
          if (!prior && approved && !history.equals(approved)) throw Error("wrong-opening");
          const checked = await (
            prior
              ? verifyAdmissionPrefix(trusted, prior.history, history)
              : verifiedWindowHead(trusted, history)
          ).catch(() => {
            throw Error("invalid-prefix");
          });
          // A schedule is authenticated by the opening. Dropping both the
          // clock table and its version bit cannot turn it into a manual poll.
          if ("window" in checked && (checked.window !== null) !== scheduled)
            throw Error("invalid-prefix");
          if (!same(checked, row)) throw Error("invalid-prefix");
          if (mode === "snapshot" && options.visit)
            await options.visit({ size: row.size, root: row.root, history: Buffer.from(history) });
          if (required && same(required, row) && required.history.equals(history))
            foundInstallation = true;
          if (known && same(known, row) && known.history.equals(history)) found = true;
          prior = {
            size: row.size,
            root: row.root,
            history,
            stored: row.history,
            frozen: false,
            previous: predecessor(prior, row.size),
          };
          if (!db.isOpen) throw Error("prefix-closed");
        }
        // Read both the marker and its required-presence flag from one
        // snapshot so a concurrent freeze cannot look like corruption.
        db.exec("BEGIN");
        try {
          if (start !== revision() || cached !== known || installed !== required) {
            if (mode === "live") throw Error("stale-prefix");
            continue;
          }
          if (!foundInstallation) throw Error("stale-prefix");
          if (!found || !prior) throw Error("invalid-prefix");
          checkClock();
          const frozen = schema.get()?.user_version === format + 2;
          const present = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='frozen'").get();
          if (frozen !== present || (known?.frozen && (!frozen || !same(known, prior))))
            throw Error("invalid-prefix");
          if (
            frozen &&
            !db
              .prepare(
                "SELECT 1 FROM frozen WHERE size=? AND root=? AND digest=? AND (SELECT count(*) FROM frozen)=1",
              )
              .get(prior.size, prior.root, digest(prior.history))
          )
            throw Error("invalid-prefix");
          prior.frozen = frozen;
        } finally {
          db.exec("ROLLBACK");
        }
        verifiedVersion = start;
        cached = prior;
        return prior;
      }
    }
    const initialTip = await tip();
    if (mode === "snapshot" || mode === "live") {
      // Only this caller can access the private connection. The first tip
      // read checked both the clock and freeze marker in one transaction.
      const { size, root, history, frozen } = initialTip;
      const snapshot = {
        size,
        root,
        history: Buffer.from(history),
        frozen,
        high: scheduled ? seenHigh : null,
      };
      checkFile();
      guard?.check();
      db.close();
      return snapshot;
    }

    return {
      ...(scheduled && { retainClock }),
      pinInstallation(expected) {
        if (!installed) {
          installed = {
            ...expected,
            history: Buffer.from(expected.history),
          };
          verifiedVersion = undefined;
        } else if (!exact(installed, expected)) throw Error("stale-prefix");
      },
      activeInstallation() {
        if (!installed) return undefined;
        if (!cached || verifiedVersion !== revision()) throw Error("stale-prefix");
        return { ...installed, history: Buffer.from(installed.history) };
      },
      async read() {
        const { size, root, history } = await tip();
        return { size, root, history: Buffer.from(history) };
      },
      async state() {
        const { size, root, history, frozen } = await tip();
        return { size, root, history: Buffer.from(history), frozen };
      },
      async reviewOpen(original, visit) {
        const before = await tip();
        if (before.frozen) throw Error("stale-prefix");
        const saved = await readRetainedSnapshot(path, trusted, original, visit);
        if (
          revision() !== verifiedVersion ||
          cached !== before ||
          saved.frozen ||
          !exact(before, saved)
        )
          throw Error("stale-prefix");
        return saved;
      },
      confirmOpen(expected) {
        if (!cached || cached.frozen || !exact(cached, expected) || revision() !== verifiedVersion)
          throw Error("stale-prefix");
      },
      confirmFrozen(expected) {
        if (!cached?.frozen || !exact(cached, expected) || revision() !== verifiedVersion)
          throw Error("stale-prefix");
      },
      confirmPrevious(prior, latest) {
        if (
          !cached?.previous ||
          cached.frozen ||
          !exact(cached.previous, prior) ||
          !exact(cached, latest)
        )
          throw Error("stale-prefix");
        // Read the physical pair in one snapshot. Compare the original full
        // or delta bytes that produced the authenticated histories above.
        const before = cached.previous;
        if (
          revision() !== verifiedVersion ||
          !db
            .prepare(`SELECT 1 FROM prefix a JOIN prefix b ON a.size=b.previous
            WHERE b.size=(SELECT max(size) FROM prefix)
              AND a.definition=b.definition AND a.code=b.code AND b.definition=? AND b.code=?
              AND a.size=? AND a.root=? AND a.history=? AND b.size=? AND b.root=? AND b.history=?`)
            .get(
              trusted.definition,
              trusted.election,
              before.size,
              before.root,
              before.stored,
              cached.size,
              cached.root,
              cached.stored,
            ) ||
          revision() !== verifiedVersion
        )
          throw Error("stale-prefix");
      },
      async freeze(expected) {
        const target = {
          size: expected.size,
          root: expected.root,
          history: copy(expected.history),
        };
        for (;;) {
          const before = await tip();
          if (!same(target, before) || !target.history.equals(before.history))
            throw Error("stale-prefix");
          if (before.frozen) return;
          db.exec("BEGIN IMMEDIATE");
          try {
            if (revision() !== verifiedVersion || cached !== before) {
              db.exec("ROLLBACK");
              continue;
            }
            db.exec(`CREATE TABLE frozen (
              size INTEGER PRIMARY KEY CHECK (size BETWEEN 1 AND 256),
              root TEXT NOT NULL, digest TEXT NOT NULL
            ) STRICT; PRAGMA user_version=${format + 2}`);
            db.prepare("INSERT INTO frozen(size, root, digest) VALUES(?,?,?)").run(
              before.size,
              before.root,
              digest(before.history),
            );
            db.exec("COMMIT");
          } catch (error) {
            if (db.isTransaction) db.exec("ROLLBACK");
            throw error;
          }
          cached = { ...before, frozen: true };
          return;
        }
      },
      async retain(bytes) {
        const history = copy(bytes);
        for (;;) {
          const before = await tip();
          if (history.equals(before.history)) return { size: before.size, root: before.root };
          if (before.frozen) throw Error("stale-prefix");
          // Recording.confirm already replayed both exact packets under these
          // pins and checked an append of one entry. Any other pair, including
          // after a failed CAS, must pass the full independent link check.
          let link = takeRecordingLink(bytes, trusted, before, history);
          if (!link) {
            const checked = await verifyAdmissionPrefix(trusted, before.history, history).catch(
              (error: unknown) => {
                if (error instanceof Error && error.message === "log.consistency")
                  throw Error("stale-prefix");
                throw error;
              },
            );
            if (!same(checked.prior, before)) throw Error("invalid-prefix");
            link = checked;
          }
          const { size, root } = link;
          if (size <= before.size) throw Error("stale-prefix");
          if (!db.isOpen) throw Error("prefix-closed");
          const stored = format !== 0 ? encodeDelta(before.history, history) : history;
          db.exec("BEGIN IMMEDIATE");
          try {
            if (revision() !== verifiedVersion || cached !== before) {
              db.exec("ROLLBACK");
              continue;
            }
            if (
              !matches.get(
                before.size,
                before.root,
                before.stored,
                trusted.definition,
                trusted.election,
              )
            )
              throw Error("invalid-prefix");
            if (!fits.get(maxBytes - stored.length)) throw Error("limits.exceeded");
            write({ size, root }, stored, before.size);
            db.exec("COMMIT");
          } catch (error) {
            if (db.isTransaction) db.exec("ROLLBACK");
            throw error;
          }
          cached = {
            size,
            root,
            history,
            stored,
            frozen: false,
            previous: predecessor(before, size),
          };
          return { size, root };
        }
      },
      close() {
        if (db.isOpen) db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
