// Interrupt the real primary transaction on either side of COMMIT. The
// independently retained voting row must also survive a lost acknowledgment.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { prepareCanvassClose, prepareVotingClose } from "../remote/format2/close.ts";
import {
  guardedVotingJournal,
  type ClosePrimaryStore,
  type ClosePair,
  type CloseStage,
} from "../remote/format2/close-dispatch.ts";
import { prepareCanvass } from "../remote/format2/finalize.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteClosePrimary as open } from "../remote/format2/sqlite-close-primary.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { setupTestElection } from "./setup-election.ts";

const [phase, directory, definition, election] = process.argv.slice(2);
assert(
  process.argv.length === 2 ||
    ((phase === "before" || phase === "after" || phase === "ack") &&
      directory &&
      definition &&
      election),
);
const { pins, history, operators } =
  phase && directory && definition && election
    ? { pins: { definition, election }, history: readFileSync(0), operators: null }
    : await setupTestElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };
const dir = directory ?? mkdtempSync(join(tmpdir(), "sv-close-primary-"));
const path = join(dir, "primary.sqlite");
const before = join(dir, "before.sqlite");

function connect(create = false, location = dir) {
  const authority = openSqliteCustody(
    join(location, "authority.sqlite"),
    pins,
    create ? { writer: "sv_first", head } : undefined,
  );
  if (create) {
    const intent = authority.change(authority.snapshot(), { kind: "begin-freeze", head });
    authority.change(intent, { kind: "acknowledge-freeze", head });
  }
  const ledger = openSqliteCloseCustody(join(location, "ledger.sqlite"), pins, authority, create);
  const primary = open(join(location, "primary.sqlite"), pins, frozen, ledger, create);
  return {
    authority,
    ledger,
    primary,
    close() {
      primary.close();
      ledger.close();
      authority.close();
    },
  };
}

function stop(when: string): never {
  assert.equal(phase, when);
  writeSync(1, when);
  process.kill(process.pid, "SIGKILL");
  assert.fail("writer survived termination");
}

function interrupt(primary: ClosePrimaryStore): ClosePrimaryStore {
  return {
    ...primary,
    async atomic(work) {
      let inserted = false;
      const result = await primary.atomic((rows, insert) =>
        work(rows, (stage, pair) => {
          insert(stage, pair);
          if (stage === "voting") {
            inserted = true;
            if (!phase) throw Error("before-commit");
            if (phase === "after") return;
            assert(statSync(path + "-journal").size > 0);
            stop("before");
          }
        }),
      );
      if (inserted) stop("after");
      return result;
    },
  };
}

function unexpected(): never {
  throw Error("unexpected-signer");
}

// The restarting process receives public history only. Kill it on the exact
// transition, without allowing a catch or finally block to run.
if (phase) {
  const { primary, authority, ledger } = connect();
  const journal = guardedVotingJournal(interrupt(primary), authority, {
    ...ledger,
    change(state, action) {
      const next = ledger.change(state, action);
      if (action.kind === "acknowledge" && action.stage === "voting") stop("ack");
      return next;
    },
  });
  await prepareCanvass(pins, frozen, "rehearsal", unexpected, journal);
  assert.fail("unexpected canvass release");
}

function crash(when: "before" | "after" | "ack") {
  const child = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), when, dir, pins.definition, pins.election],
    { input: history, encoding: "utf8", timeout: 30000 },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, when);
}

assert(operators);
const statement = await prepareVotingClose(pins, history);
// Hold one signed reply while a separate connection chooses and acknowledges
// a different genuine signature for the same pending voting request.
async function race(sign: NonNullable<typeof operators>["voting"]) {
  const location = mkdtempSync(join(dir, "race-"));
  const slow = connect(true, location);
  const fast = connect(false, location);
  try {
    const journal = (store: typeof slow) =>
      guardedVotingJournal(store.primary, store.authority, store.ledger);
    let chosen: Buffer | undefined;
    const delayed = await prepareCanvass(
      pins,
      frozen,
      "rehearsal",
      async (message) => {
        assert.deepEqual(message, statement);
        const losing = await sign(message);
        chosen = await prepareCanvass(
          pins,
          frozen,
          "rehearsal",
          async (other) => {
            assert.deepEqual(other, statement);
            assert.equal(fast.ledger.snapshot().serial, 4);
            return sign(other);
          },
          journal(fast),
        );
        assert.equal(slow.ledger.snapshot().serial, 6);
        assert.notDeepEqual(chosen, await prepareCanvassClose(pins, history, losing));
        return losing;
      },
      journal(slow),
    );
    assert.deepEqual(delayed, chosen);
    const state = fast.ledger.snapshot();
    assert.equal(state.serial, 6);
    assert.deepEqual(state, slow.ledger.snapshot());
    const saved = await slow.primary.atomic((rows) => rows.voting);
    assert(saved);
    assert.deepEqual(state.voting, { ...saved, acknowledged: true });
    assert.deepEqual(
      await prepareCanvass(pins, frozen, "rehearsal", unexpected, journal(fast)),
      chosen,
    );
  } finally {
    fast.close();
    slow.close();
  }
}

let db = connect(true);
try {
  await race(operators.voting);
  const { ledger, primary } = db;
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.throws(() => open(path, pins, frozen, ledger, true), { code: "EEXIST" });
  assert.throws(() => open(before, pins, frozen, ledger), { code: "ENOENT" });
  const other = "0a".repeat(32);
  assert.throws(() => open(path, { ...pins, election: other }, frozen, ledger), mismatch);
  assert.throws(() => open(path, pins, { ...frozen, root: other }, ledger), mismatch);
  const changed = Buffer.from(history);
  changed[0] = changed.readUInt8() ^ 1;
  assert.throws(() => open(path, pins, { ...frozen, history: changed }, ledger), mismatch);
  assert.throws(
    () => open(path, pins, frozen, { id: other, reservationId: ledger.reservationId }),
    mismatch,
  );
  assert.throws(() => open(path, pins, frozen, { id: ledger.id, reservationId: other }), mismatch);

  // A write capability must be usable only inside its own synchronous transaction.
  let escaped: (stage: CloseStage, pair: ClosePair) => void = unexpected;
  await primary.atomic((_, insert) => {
    escaped = insert;
  });
  const sentinel = { request: Buffer.of(2), response: Buffer.of(1) };
  assert.throws(() => escaped("freeze", sentinel), invalid);
  await primary.atomic(() => assert.throws(() => escaped("freeze", sentinel), invalid));
  await assert.rejects(
    primary.atomic((_, insert) => {
      insert("freeze", sentinel);
      return Promise.resolve();
    }),
    invalid,
  );
  assert.deepEqual(await primary.atomic((rows) => rows), { freeze: null, voting: null });

  let calls = 0;
  const journal = guardedVotingJournal(interrupt(primary), db.authority, ledger);
  await assert.rejects(
    prepareCanvass(
      pins,
      frozen,
      "rehearsal",
      async (bytes) => {
        assert.equal(++calls, 1);
        assert.deepEqual(bytes, statement);
        assert.equal(ledger.snapshot().serial, 4);
        return operators.voting(bytes);
      },
      journal,
    ),
    { message: "before-commit" },
  );
  assert.equal(calls, 1);
  const retained = ledger.snapshot();
  const winner = retained.voting;
  assert(winner?.response && !winner.acknowledged);
  assert.equal(retained.serial, 5);
  const pair = { request: winner.request, response: winner.response };
  db.close();
  await assert.rejects(
    primary.atomic((rows) => rows),
    { message: "custody-closed" },
  );
  copyFileSync(path, before);
  crash("before");

  db = connect();
  const cut = await db.primary.atomic((rows) => rows);
  assert(cut.freeze && !cut.voting);
  assert.deepEqual(retained.freeze, { ...cut.freeze, acknowledged: true });
  assert.deepEqual(db.ledger.snapshot(), retained);

  // A trigger can corrupt the row after INSERT reports success. The primary
  // must roll back before acknowledging, leaving the chosen reply recoverable.
  const retry = () =>
    prepareCanvass(
      pins,
      frozen,
      "rehearsal",
      unexpected,
      guardedVotingJournal(db.primary, db.authority, db.ledger),
    );
  const trigger = new DatabaseSync(path);
  try {
    trigger.exec(`CREATE TRIGGER alter_vote AFTER INSERT ON close_primary
      WHEN NEW.stage='voting' BEGIN
        UPDATE close_primary SET response=x'00' WHERE stage='voting';
      END`);
    await assert.rejects(retry(), invalid);
    assert.deepEqual(await db.primary.atomic((rows) => rows), cut);
    assert.deepEqual(db.ledger.snapshot(), retained);
    trigger.exec("DROP TRIGGER alter_vote");
  } finally {
    trigger.close();
  }
  db.close();
  crash("after");

  db = connect();
  assert.deepEqual(db.ledger.snapshot(), retained);
  const committed = { ...cut, voting: pair };
  assert.deepEqual(await db.primary.atomic((rows) => rows), committed);
  await assert.rejects(
    db.primary.atomic((_, insert) => insert("voting", pair)),
    mismatch,
  );
  const end = 4 + pair.response.readUInt32BE();
  const entry = pair.response.subarray(4, end);
  const body = pair.response.subarray(end + 4);
  assert.deepEqual(Buffer.concat([frame(entry), frame(body)]), pair.response);
  const expected = await prepareCanvassClose(pins, history, { entry, body });
  const complete = { ...retained, serial: 6, voting: { ...pair, acknowledged: true } };
  db.close();
  crash("ack");

  db = connect();
  assert.deepEqual(db.ledger.snapshot(), complete);
  assert.deepEqual(await retry(), expected);
  assert.deepEqual(db.ledger.snapshot(), complete);
  assert.deepEqual(await db.primary.atomic((rows) => rows), committed);
  db.close();

  // A coherent earlier copy is still rollback once voting was acknowledged.
  const edited = join(dir, "edited.sqlite");
  copyFileSync(path, edited);
  copyFileSync(before, path);
  db = connect();
  await assert.rejects(retry(), mismatch);
  assert.deepEqual(await db.primary.atomic((rows) => rows), cut);
  assert.deepEqual(db.ledger.snapshot(), complete);

  const sql = new DatabaseSync(edited);
  try {
    sql.exec("UPDATE close_primary SET response = x'00' WHERE stage = 'voting'");
  } finally {
    sql.close();
  }
  assert.throws(() => open(edited, pins, frozen, db.ledger), invalid);
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "SQLite close primary: competing signatures, altered writes, interrupted commits and rollback checked",
);
