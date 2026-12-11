// Use the recorder's actual WAL journal. Keep its retained history, reservation
// authority and close ledger in separate files and reopen them independently.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareCanvassClose, prepareVotingClose } from "../remote/format2/close.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import type { RecorderClose } from "../remote/format2/recorder-close.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore, type RecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, operators } = await scheduledElection();
const head = await verifyHead(pins, history);
const wrong = { ...head, root: "11".repeat(32) };
const statement = await prepareVotingClose(pins, history);
const writer = "sv_first";
const mismatch = { message: "custody-mismatch" };
const stale = { message: "stale-prefix" };
const unsupported = { message: "custody-unsupported" };
const dir = mkdtempSync(join(tmpdir(), "sv-recorder-close-"));
let unexpectedCalls = 0;
function unexpected(): never {
  unexpectedCalls++;
  throw Error("unexpected signer or clock sample");
}
const blocked = { voting: unexpected, canvass: unexpected, count: unexpected, witness: unexpected };

function unavailable(store: RecordingStore) {
  assert.equal(store.bindClose, undefined);
  assert.equal(store.prepareCanvass, undefined);
  assert.equal(store.prepareClosed, undefined);
  assert.equal(store.prepareTally, undefined);
}

function retained(store: RecordingStore): asserts store is RecordingStore & RecorderClose {
  assert(typeof store.bindClose === "function" && typeof store.prepareCanvass === "function");
  assert(typeof store.prepareClosed === "function" && typeof store.prepareTally === "function");
}

async function provision(path: string) {
  const authority = openSqliteCustody(path + ".authority", pins, { writer, head });
  const prefix = await openPrefix(path + ".prefix", pins, history);
  const raw = await openRecordingStore(path, pins, history, () => 200, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  try {
    unavailable(raw);
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o077, 0);
    assert.deepEqual(await store.freeze(head), { ...head, history });
    assert.equal(authority.snapshot().freeze, "frozen");
    assert.equal(authority.closeBinding(), null);
    openSqliteCloseCustody(path + ".ledger", pins, authority, true).close();
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

// No path after freeze may resample the clock, even on a failed attempt.
async function connect(path: string, file = path) {
  const authority = openSqliteCustody(path + ".authority", pins);
  const prefix = await openPrefix(path + ".prefix", pins);
  const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority);
  const raw = await openRecordingStore(file, pins, undefined, unexpected, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  const db = new DatabaseSync(file);
  assert.equal(db.prepare("PRAGMA journal_mode").get()?.["journal_mode"], "wal");
  unavailable(raw);
  retained(store);
  const rows = () =>
    db
      .prepare("SELECT stage FROM journal ORDER BY stage")
      .all()
      .map((row) => row["stage"]);
  const replay = () => store.prepareCanvass(head, ledger, "rehearsal", unexpected);
  return {
    db,
    raw,
    store,
    prefix,
    ledger,
    authority,
    rows,
    replay,
    close: () => {
      db.close();
      store.close();
      ledger.close();
      prefix.close();
      authority.close();
    },
  };
}

async function bind(path: string) {
  await provision(path);
  copyFileSync(path, path + ".unbound");
  const legacy = path + ".v1";
  copyFileSync(path, legacy);
  const edit = new DatabaseSync(legacy);
  try {
    edit.exec("DROP TABLE close_binding; PRAGMA user_version=1");
  } finally {
    edit.close();
  }
  const prior = await connect(path, legacy);
  try {
    assert.deepEqual(await prior.store.state(), { ...head, history, frozen: true });
    await assert.rejects(prior.store.bindClose(head, prior.ledger), unsupported);
    await assert.rejects(prior.replay(), unsupported);
    await assert.rejects(
      prior.store.prepareTally(head, prior.ledger, "rehearsal", blocked),
      unsupported,
    );
    assert.equal(prior.authority.closeBinding(), null);
    assert.deepEqual(prior.rows(), []);
  } finally {
    prior.close();
  }
  const { raw, store, ledger, authority, db, rows, replay, close } = await connect(path);
  const other = openSqliteCloseCustody(path + ".other", pins, authority, true);
  try {
    assert.notEqual(ledger.id, other.id);
    assert.deepEqual(ledger.snapshot(), other.snapshot());
    await assert.rejects(replay(), mismatch);
    await assert.rejects(store.bindClose(wrong, ledger), /stale-head/);
    assert.equal(authority.closeBinding(), null);
    const binding = {
      id: ledger.id,
      reservationId: authority.id,
      head,
      pins,
      historyDigest: createHash("sha256").update(history).digest("hex"),
    };
    // The authority commits intent before the recorder can commit its binding.
    db.exec(`CREATE TRIGGER interrupt AFTER UPDATE ON close_binding
      BEGIN SELECT RAISE(ABORT,'binding-interrupted'); END`);
    await assert.rejects(store.bindClose(head, ledger), /binding-interrupted/);
    db.exec("DROP TRIGGER interrupt");
    assert.deepEqual(authority.closeBinding(), { binding, acknowledged: false });
    assert.equal(db.prepare("SELECT ledger_id FROM close_binding").get()?.["ledger_id"], null);
    await assert.rejects(store.bindClose(head, other), mismatch);
    await assert.rejects(replay(), mismatch);
    await store.bindClose(head, ledger);
    await store.bindClose(head, ledger);
    assert.deepEqual(authority.closeBinding(), { binding, acknowledged: true });
    assert.equal(db.prepare("SELECT ledger_id FROM close_binding").get()?.["ledger_id"], ledger.id);
    await assert.rejects(store.bindClose(head, other), mismatch);
    await assert.rejects(store.prepareCanvass(head, other, "rehearsal", unexpected), mismatch);
    await assert.rejects(store.prepareTally(head, other, "rehearsal", blocked), mismatch);
    await assert.rejects(
      store.prepareCanvass(wrong, ledger, "rehearsal", unexpected),
      /stale-head/,
    );
    await assert.rejects(raw.finalize(head, blocked, "rehearsal"), unsupported);
    await assert.rejects(store.finalize(head, blocked, "rehearsal"), unsupported);
    assert.deepEqual(rows(), []);
    assert.deepEqual(ledger.snapshot(), other.snapshot());
    assert.equal(ledger.snapshot().serial, 0);
  } finally {
    other.close();
    close();
  }

  // Even before the first close request, an acknowledged binding rules
  // out an older recorder with identical frozen history and empty slots.
  const old = await connect(path, path + ".unbound");
  const substitute = openSqliteCloseCustody(path + ".other", pins, old.authority);
  try {
    assert.deepEqual(old.ledger.snapshot(), substitute.snapshot());
    await assert.rejects(old.store.bindClose(head, substitute), mismatch);
    await assert.rejects(
      old.store.prepareCanvass(head, substitute, "rehearsal", unexpected),
      mismatch,
    );
    await assert.rejects(old.replay(), mismatch);
    await assert.rejects(old.store.bindClose(head, old.ledger), mismatch);
    assert.equal(old.db.prepare("SELECT ledger_id FROM close_binding").get()?.["ledger_id"], null);
    assert.deepEqual(old.rows(), []);
    assert.equal(old.ledger.snapshot().serial, 0);
  } finally {
    substitute.close();
    old.close();
  }
}

async function refuseChanges(path: string) {
  const { db, authority, ledger, raw, rows, replay, close } = await connect(path);
  const before = ledger.snapshot();
  const missing = await openPrefix(path + ".unfrozen", pins, history);
  try {
    assert(typeof missing.retainClock === "function");
    await missing.retainClock(0, 200);
    const unfrozen = withRetention(raw, pins, missing);
    retained(unfrozen);
    await assert.rejects(unfrozen.prepareCanvass(head, ledger, "rehearsal", unexpected), stale);
    assert(!(await missing.state()).frozen);
    db.exec("UPDATE election SET high=199");
    await assert.rejects(replay(), stale);
    db.exec("UPDATE election SET high=200");
    db.exec("DELETE FROM frozen");
    await assert.rejects(replay(), mismatch);
    db.prepare("INSERT INTO frozen VALUES(1,?,?)").run(head.size, head.root);
    db.prepare("INSERT INTO slots VALUES(?,x'01',x'',NULL)").run(head.size);
    await assert.rejects(replay(), mismatch);
    db.exec("DELETE FROM slots");
    const altered = Buffer.from(history);
    altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1;
    const change = db.prepare("UPDATE history SET history=? WHERE size=?");
    change.run(altered, head.size);
    await assert.rejects(replay(), mismatch);
    change.run(history, head.size);
    // Later and unknown rows must stop even a shorter replay. A lookup
    // limited to the first two slots would miss all these discrepancies.
    for (const stage of ["canvass", "guardians", "counts", "count-witness", "unknown"]) {
      db.prepare("INSERT INTO journal VALUES(1,?,x'01',x'01')").run(stage);
      await assert.rejects(replay(), mismatch);
      assert.deepEqual(rows(), [stage]);
      db.exec("DELETE FROM journal");
    }
    assert.deepEqual(ledger.snapshot(), before);
    assert.equal(authority.snapshot().freeze, "frozen");
  } finally {
    missing.close();
    close();
  }
}

async function resumeWinner(path: string) {
  let calls = 0;
  const first = await connect(path);
  let expected: Buffer | undefined;
  try {
    const { db, store, ledger, rows } = first;
    db.exec(`CREATE TRIGGER interrupt AFTER INSERT ON journal WHEN NEW.stage='voting'
      BEGIN SELECT RAISE(ABORT,'voting-write-interrupted'); END`);
    await assert.rejects(
      store.prepareCanvass(head, ledger, "rehearsal", async (bytes) => {
        assert.equal(++calls, 1);
        assert.deepEqual(bytes, statement);
        assert.deepEqual(rows(), ["freeze"]);
        assert.equal(ledger.snapshot().serial, 4);
        // A separate writer can take the lock while the signer is running.
        db.exec("BEGIN IMMEDIATE; ROLLBACK");
        const signed = await operators.voting(bytes);
        expected = await prepareCanvassClose(pins, history, signed);
        return signed;
      }),
      /voting-write-interrupted/,
    );
    db.exec("DROP TRIGGER interrupt");
    assert.deepEqual(rows(), ["freeze"]);
    const saved = ledger.snapshot();
    assert.equal(saved.serial, 5);
    assert(saved.voting?.response && !saved.voting.acknowledged);
  } finally {
    first.close();
  }

  // Copy only after the last WAL connection closes. The earlier snapshot
  // has the right binding, frozen history and sentinel, but no voting row.
  const earlier = path + ".earlier";
  const altered = path + ".altered";
  copyFileSync(path, earlier);
  assert(expected);
  for (const serial of [5, 6]) {
    const { store, db, ledger, rows, replay, close } = await connect(path);
    try {
      assert.equal(ledger.snapshot().serial, serial);
      await assert.rejects(store.prepareCanvass(head, ledger, "external", unexpected), mismatch);
      assert.equal(ledger.snapshot().serial, serial);
      assert.deepEqual(await replay(), expected);
      const complete = ledger.snapshot();
      assert.equal(complete.serial, 6);
      assert(complete.voting?.acknowledged);
      assert.deepEqual(rows(), ["freeze", "voting"]);
      for (const stage of ["freeze", "voting"] as const) {
        const pair = db.prepare("SELECT request,response FROM journal WHERE stage=?").get(stage);
        const saved = complete[stage];
        assert(saved?.response);
        assert.deepEqual(pair?.["request"], new Uint8Array(saved.request));
        assert.deepEqual(pair?.["response"], new Uint8Array(saved.response));
      }
      await assert.rejects(store.finalize(head, blocked, "rehearsal"), unsupported);
      if (serial === 6) {
        db.exec("DELETE FROM journal WHERE stage='voting'");
        await assert.rejects(replay(), mismatch);
        assert.deepEqual(rows(), ["freeze"]);
        assert.deepEqual(ledger.snapshot(), complete);
      }
    } finally {
      close();
    }
    if (serial === 5) copyFileSync(path, altered);
  }
  await refuseRestored(path, earlier, altered);
  assert.equal(calls, 1);
}

async function refuseRestored(path: string, earlier: string, altered: string) {
  // Change a byte after acknowledgment, preserving the response framing.
  const edit = new DatabaseSync(altered);
  try {
    const row = edit.prepare("SELECT response FROM journal WHERE stage='voting'").get();
    assert(row?.["response"] instanceof Uint8Array);
    const bytes = Buffer.from(row["response"]);
    bytes[bytes.length - 1] = bytes.readUInt8(bytes.length - 1) ^ 1;
    assert.equal(
      edit.prepare("UPDATE journal SET response=? WHERE stage='voting'").run(bytes).changes,
      1,
    );
  } finally {
    edit.close();
  }
  for (const file of [earlier, altered]) {
    const { store, db, authority, ledger, rows, replay, close } = await connect(path, file);
    try {
      const complete = ledger.snapshot();
      const pin = authority.closeBinding();
      assert(complete.serial === 6 && complete.voting?.acknowledged && pin?.acknowledged);
      assert.equal(
        db.prepare("SELECT ledger_id FROM close_binding").get()?.["ledger_id"],
        ledger.id,
      );
      assert.deepEqual(rows(), file === earlier ? ["freeze"] : ["freeze", "voting"]);
      const saved = db.prepare("SELECT * FROM journal ORDER BY stage");
      const before = saved.all();
      await assert.rejects(replay(), mismatch);
      await assert.rejects(store.bindClose(head, ledger), mismatch);
      assert.deepEqual(saved.all(), before);
      assert.deepEqual(ledger.snapshot(), complete);
      assert.deepEqual(authority.closeBinding(), pin);
    } finally {
      close();
    }
  }
}

// The signature is valid, but its writer lost authority while waiting.
async function fence(path: string) {
  await provision(path);
  const { authority, store, ledger, rows, replay, close } = await connect(path);
  try {
    await store.bindClose(head, ledger);
    let entered = false;
    await assert.rejects(
      store.prepareCanvass(head, ledger, "rehearsal", async (bytes) => {
        assert.deepEqual(bytes, statement);
        const signed = await operators.voting(bytes);
        authority.change(authority.snapshot(), { kind: "fence" });
        entered = true;
        return signed;
      }),
      mismatch,
    );
    assert(entered);
    await assert.rejects(replay(), mismatch);
    assert.deepEqual(rows(), ["freeze"]);
    // A fence also disables public ledger reads. Inspect the stopped
    // writer's durable progress directly to exclude a retained late reply.
    const saved = new DatabaseSync(path + ".ledger", { readOnly: true });
    try {
      assert.deepEqual(
        { ...saved.prepare("SELECT serial, voting_response FROM close_custody").get() },
        { serial: 4, voting_response: null },
      );
    } finally {
      saved.close();
    }
  } finally {
    close();
  }
}

async function ordinary() {
  const raw = await openRecordingStore(join(dir, "ordinary"), pins, history, () => 200);
  const prefix = await openPrefix(join(dir, "ordinary-prefix"), pins, history);
  try {
    unavailable(raw);
    unavailable(withRetention(raw, pins, prefix));
  } finally {
    raw.close();
    prefix.close();
  }
}

try {
  const path = join(dir, "recorder");
  await ordinary();
  await bind(path);
  await refuseChanges(path);
  await resumeWinner(path);
  await fence(join(dir, "fenced"));
  assert.equal(unexpectedCalls, 0);
  console.log(
    "The guarded SQLite recorder replayed the voting winner and rejected stale bindings.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
