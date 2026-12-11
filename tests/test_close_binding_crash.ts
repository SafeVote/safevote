// Only the child intercepts COMMIT. It has the public pins and paths, no
// signing keys. Each restart continues from the previous child's last write.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";

const writer = "sv_first";
const mismatch = { message: "custody-mismatch" };
function unexpected(): never {
  throw Error("unexpected signer or clock sample");
}

async function reopen(path: string, pins: Pins) {
  const authority = openSqliteCustody(path + ".authority", pins);
  const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority);
  const prefix = await openPrefix(path + ".prefix", pins);
  const raw = await openRecordingStore(path, pins, undefined, unexpected, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  assert(store.bindClose && store.prepareCanvass);
  return {
    authority,
    ledger,
    prefix,
    bind: store.bindClose,
    prepare: store.prepareCanvass,
    close() {
      store.close();
      prefix.close();
      ledger.close();
      authority.close();
    },
  };
}

function stop(phase: string): never {
  writeSync(1, phase);
  process.kill(process.pid, "SIGKILL");
  assert.fail("writer survived termination");
}

async function interrupt(path: string, pins: Pins, phase: string) {
  const { ledger, authority, bind } = await reopen(path, pins);
  const head = authority.snapshot().head;
  // A one-shot mock restores the native method before this callback runs.
  function intercept(this: DatabaseSync, sql: string) {
    const file = sql === "COMMIT" ? this.location() : null;
    if (file === path && (phase === "before" || phase === "after")) {
      assert(this.isTransaction);
      assert.equal(
        this.prepare("SELECT ledger_id FROM close_binding").get()?.["ledger_id"],
        ledger.id,
      );
      const intent = authority.closeBinding();
      assert(intent && !intent.acknowledged && intent.binding.id === ledger.id);
      if (phase === "before") stop(phase);
      this.exec(sql);
      assert(!this.isTransaction);
      stop(phase);
    }
    this.exec(sql);
    if (file === path + ".authority") {
      const row = this.prepare("SELECT close_id,close_ack FROM custody").get();
      assert.equal(row?.["close_id"], ledger.id);
      if (
        (phase === "intent" && row?.["close_ack"] === 0) ||
        (phase === "ack" && row?.["close_ack"] === 1)
      )
        stop(phase);
    }
    mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
  }
  mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
  await bind(head, ledger);
  assert.fail("binding returned without reaching the selected commit");
}

async function exercise(path: string) {
  const { pins, history } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const authority = openSqliteCustody(path + ".authority", pins, { writer, head });
  const prefix = await openPrefix(path + ".prefix", pins, history);
  const raw = await openRecordingStore(path, pins, history, () => 200, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  const historyDigest = createHash("sha256").update(history).digest("hex");
  let id: string;
  const reservationId = authority.id;
  try {
    await store.freeze(head);
    const original = openSqliteCloseCustody(path + ".ledger", pins, authority, true);
    id = original.id;
    original.close();
    openSqliteCloseCustody(path + ".other", pins, authority, true).close();
    assert.equal(authority.closeBinding(), null);
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }

  for (const phase of ["intent", "before", "after", "ack"]) {
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), path, pins.definition, pins.election, phase],
      { encoding: "utf8", timeout: 30000 },
    );
    assert.ifError(child.error);
    assert.equal(child.signal, "SIGKILL", child.stderr);
    assert.equal(child.stdout, phase);

    const resumed = await reopen(path, pins);
    const other = openSqliteCloseCustody(path + ".other", pins, resumed.authority);
    const db = new DatabaseSync(path, { readOnly: true });
    const bound = phase === "after" || phase === "ack";
    const acknowledged = phase === "ack";
    function check() {
      assert.deepEqual(resumed.authority.closeBinding(), {
        binding: { id, reservationId, pins, head, historyDigest },
        acknowledged,
      });
      const row = db.prepare("SELECT * FROM close_binding").get();
      assert.deepEqual(
        { ...row },
        {
          id: 1,
          ledger_id: bound ? id : null,
          reservation_id: bound ? reservationId : null,
          definition: bound ? pins.definition : null,
          code: bound ? pins.election : null,
          size: bound ? head.size : null,
          root: bound ? head.root : null,
          history_digest: bound ? historyDigest : null,
        },
      );
      assert.equal(db.prepare("SELECT 1 FROM journal").get(), undefined);
      assert.equal(resumed.ledger.snapshot().serial, 0);
      assert.deepEqual(resumed.ledger.snapshot(), other.snapshot());
    }
    try {
      assert.notEqual(id, other.id);
      assert.equal(resumed.ledger.id, id);
      assert.deepEqual(await resumed.prefix.state(), { ...head, history, frozen: true });
      check();
      await assert.rejects(resumed.bind(head, other), mismatch);
      await assert.rejects(resumed.prepare(head, other, "rehearsal", unexpected), mismatch);
      if (acknowledged) await resumed.bind(head, resumed.ledger);
      else
        await assert.rejects(
          resumed.prepare(head, resumed.ledger, "rehearsal", unexpected),
          mismatch,
        );
      check();
    } finally {
      db.close();
      other.close();
      resumed.close();
    }
  }
}

const [, , path, definition, election, phase] = process.argv;
if (path && definition && election && phase) {
  await interrupt(path, { definition, election }, phase);
} else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-close-binding-crash-")));
  try {
    await exercise(join(dir, "recorder.sqlite"));
    console.log(
      "Recorder binding survived process loss at intent, primary commit and acknowledgement.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
