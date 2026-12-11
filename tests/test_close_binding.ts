// A frozen reservation authority may select one close journal. Two handles
// must see the same choice even though pinning never advances the intake log.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CloseBinding } from "../remote/format2/persistence.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const dir = mkdtempSync(join(tmpdir(), "sv-close-binding-"));
const path = join(dir, "authority.sqlite");
const pending = join(dir, "pending.sqlite");
const invalid = { message: "invalid-custody" };
const mismatch = { message: "custody-mismatch" };
const other = "04".repeat(32);

function edit(file: string, sql: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

try {
  const first = openSqliteCustody(path, pins, { writer: "sv_first", head });
  const peer = openSqliteCustody(path, pins);
  const binding: CloseBinding = {
    id: "05".repeat(32),
    reservationId: first.id,
    historyDigest: "06".repeat(32),
    pins,
    head,
  };
  const rival = { ...binding, id: other };
  const intent = { binding, acknowledged: false };
  const confirmed = { binding, acknowledged: true };
  try {
    assert.equal(first.closeBinding(), null);
    assert.throws(() => first.bindClose(binding, false), mismatch);
    const closing = first.change(first.snapshot(), { kind: "begin-freeze", head });
    assert.throws(() => first.bindClose(binding, false), mismatch);
    const frozen = first.change(closing, { kind: "acknowledge-freeze", head });
    assert.throws(() => first.bindClose(binding, true), mismatch);
    for (const wrong of [
      { ...binding, reservationId: other },
      { ...binding, pins: { ...pins, election: other } },
      { ...binding, pins: { ...pins, definition: other } },
      { ...binding, head: { ...head, root: other } },
      { ...binding, head: { ...head, size: head.size + 1 } },
    ])
      assert.throws(() => first.bindClose(wrong, false), mismatch);
    assert.throws(() => first.bindClose({ ...binding, id: "A".repeat(64) }, false), invalid);
    assert.throws(() => first.bindClose({ ...binding, historyDigest: "" }, false), invalid);
    assert.equal(peer.closeBinding(), null);

    edit(
      path,
      `CREATE TRIGGER swap AFTER UPDATE ON custody BEGIN
      UPDATE custody SET close_id='${other}'; END`,
    );
    assert.throws(() => first.bindClose(binding, false), invalid);
    edit(path, "DROP TRIGGER swap");
    assert.equal(first.closeBinding(), null);
    first.bindClose(binding, false);
    assert.throws(() => peer.bindClose(rival, false), mismatch);
    assert.throws(() => peer.bindClose(rival, true), mismatch);
    assert.throws(() => peer.bindClose({ ...binding, historyDigest: other }, true), mismatch);
    peer.bindClose(binding, false);
    assert.deepEqual(peer.closeBinding(), intent);
    assert.deepEqual(peer.snapshot(), frozen);
    edit(
      path,
      `CREATE TRIGGER interrupt AFTER UPDATE ON custody
      BEGIN SELECT RAISE(ABORT,'lost-ack'); END`,
    );
    assert.throws(() => peer.bindClose(binding, true), /lost-ack/);
    edit(path, "DROP TRIGGER interrupt");
    assert.deepEqual(first.closeBinding(), intent);
  } finally {
    first.close();
    peer.close();
  }
  assert.throws(() => first.closeBinding(), /custody-closed/);
  copyFileSync(path, pending);
  const restart = openSqliteCustody(path, pins);
  const observer = openSqliteCustody(path, pins);
  try {
    assert.deepEqual(restart.closeBinding(), intent);
    restart.bindClose(binding, true);
    observer.bindClose(binding, true);
    assert.throws(() => restart.bindClose(binding, false), mismatch);
    assert.throws(() => restart.bindClose(rival, true), mismatch);
    const detached = observer.closeBinding();
    assert(detached);
    detached.binding.head.size++;
    detached.binding.pins.definition = other;
    assert.deepEqual(observer.closeBinding(), confirmed);
  } finally {
    restart.close();
    observer.close();
  }

  for (const sql of [
    "PRAGMA user_version=3",
    "ALTER TABLE custody DROP COLUMN close_id",
    "ALTER TABLE custody DROP COLUMN close_history",
    "ALTER TABLE custody DROP COLUMN close_ack",
    "UPDATE custody SET close_ack=0",
    "UPDATE custody SET close_id=NULL, close_history=NULL, close_ack=NULL",
    `UPDATE custody SET close_id='${other}'`,
    `UPDATE custody SET close_history='${other}'`,
  ]) {
    const broken = join(dir, "broken.sqlite");
    copyFileSync(path, broken);
    edit(broken, sql);
    assert.throws(() => openSqliteCustody(broken, pins), invalid);
  }

  const fenced = openSqliteCustody(path, pins);
  try {
    assert.deepEqual(fenced.closeBinding(), confirmed);
    fenced.change(fenced.snapshot(), { kind: "fence" });
    assert.throws(() => fenced.bindClose(binding, true), mismatch);
    assert.deepEqual(fenced.closeBinding(), confirmed);
  } finally {
    fenced.close();
  }

  // Restore an internally valid earlier row at the same intake serial.
  const live = openSqliteCustody(pending, pins);
  try {
    const old = join(dir, "old.sqlite");
    copyFileSync(pending, old);
    live.bindClose(binding, true);
    const db = new DatabaseSync(pending);
    try {
      db.prepare("ATTACH DATABASE ? AS old").run(old);
      db.exec(
        "BEGIN IMMEDIATE; DELETE FROM custody; INSERT INTO custody SELECT * FROM old.custody; COMMIT",
      );
    } finally {
      db.close();
    }
    assert.throws(() => live.closeBinding(), mismatch);
    assert.throws(() => live.snapshot(), mismatch);
  } finally {
    live.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Reservation custody pinned one close journal across restart, interrupted writes and fencing.",
);
