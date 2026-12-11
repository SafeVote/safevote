// Even two fresh authorities holding the identical election and writer are
// distinct. A coherent backup of one authority retains its original ID.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  checkCustodyId,
  custodyDispatch,
  initialCustodyId,
} from "../remote/format2/custody-dispatch.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const writer = "sv_first";
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };
const dir = mkdtempSync(join(tmpdir(), "sv-custody-identity-"));
const path = join(dir, "first.sqlite");
const other = join(dir, "second.sqlite");

function edit(file: string, sql: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

try {
  const first = openSqliteCustody(path, pins, { writer, head });
  const second = openSqliteCustody(other, pins, { writer, head });
  const id = first.id;
  const binding = { writer, authority: first };
  try {
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.match(second.id, /^[a-f0-9]{64}$/);
    assert.notEqual(id, second.id);
    assert.deepEqual(first.snapshot(), second.snapshot());
    assert.equal(Reflect.set(first, "id", second.id), false);
    assert.equal(initialCustodyId(pins, head, binding), id);
    assert.equal(initialCustodyId(pins, head), "ordinary");
    checkCustodyId("ordinary");
    checkCustodyId(id, binding);
    assert.throws(() => checkCustodyId(id, { writer, authority: second }), mismatch);
    assert.throws(() => checkCustodyId("ordinary", binding), mismatch);
    assert.throws(() => checkCustodyId(id), mismatch);
    for (const marker of [undefined, null, 0, "", "unknown", id + "\0"]) {
      assert.throws(() => checkCustodyId(marker), mismatch);
      assert.throws(() => checkCustodyId(marker, binding), mismatch);
    }
    for (const bad of ["ordinary", "A".repeat(64), "a".repeat(63), id + "\n"])
      assert.throws(
        () => initialCustodyId(pins, head, { writer, authority: { ...first, id: bad } }),
        invalid,
      );
    assert.throws(
      () => initialCustodyId({ ...pins, definition: pins.election }, head, binding),
      mismatch,
    );
    assert.throws(
      () => initialCustodyId(pins, { ...head, root: pins.election }, binding),
      mismatch,
    );
    assert.throws(() => initialCustodyId(pins, head, { ...binding, writer: "sv_next" }), mismatch);

    // A changed ID alone invalidates the checksum even on a fresh open.
    const damaged = join(dir, "damaged.sqlite");
    copyFileSync(path, damaged);
    edit(damaged, `UPDATE custody SET authority_id='${second.id}'`);
    assert.throws(() => openSqliteCustody(damaged, pins), invalid);
    const legacy = join(dir, "legacy.sqlite");
    copyFileSync(path, legacy);
    edit(legacy, "ALTER TABLE custody DROP COLUMN authority_id; PRAGMA user_version=1");
    assert.throws(() => openSqliteCustody(legacy, pins), invalid);

    // The pre-freeze schema still had an authority ID, but no phase. A
    // matching ID, writer and head cannot authorize an implicit upgrade.
    const previous = join(dir, "previous.sqlite");
    copyFileSync(path, previous);
    edit(previous, "ALTER TABLE custody DROP COLUMN freeze; PRAGMA user_version=2");
    assert.throws(() => openSqliteCustody(previous, pins), invalid);
    edit(previous, "PRAGMA user_version=3");
    assert.throws(() => openSqliteCustody(previous, pins), invalid);

    const opening = first.snapshot();
    edit(
      path,
      `CREATE TRIGGER swap AFTER UPDATE ON custody BEGIN
      UPDATE custody SET authority_id='${second.id}'; END`,
    );
    assert.throws(() => first.change(opening, { kind: "fence" }), invalid);
    edit(path, "DROP TRIGGER swap");
    assert.deepEqual(first.snapshot(), opening);

    const reservation = { position: head.size, payload: Buffer.of(1), credential: Buffer.alloc(0) };
    const reserved = first.change(opening, { kind: "reserve", reservation });
    assert.throws(() => initialCustodyId(pins, head, binding), mismatch);
    let current = id;
    const dispatch = custodyDispatch(pins, {
      writer,
      authority: {
        ...first,
        get id() {
          return current;
        },
      },
    });
    dispatch.signing(head, reservation);
    current = second.id;
    assert.throws(() => dispatch.signing(head, reservation), mismatch);
    const fenced = first.change(reserved, { kind: "fence" });
    const promoted = first.change(fenced, {
      kind: "promote",
      writer: "sv_next",
      head,
      pending: reservation,
    });
    const next = { size: 13, root: "04".repeat(32) };
    const done = first.change(promoted, { kind: "acknowledge", reservation, head: next });
    // Matching active writer, head and empty pending cannot erase prior use.
    assert.throws(
      () => initialCustodyId(pins, next, { writer: "sv_next", authority: first }),
      mismatch,
    );
    const staged = first.change(done, { kind: "begin-freeze", head: next });
    assert.equal(staged.freeze, "intent");
    checkCustodyId(id, { writer: "sv_next", authority: first });
    assert.throws(() => checkCustodyId(id, { writer: "sv_next", authority: second }), mismatch);
  } finally {
    first.close();
    second.close();
  }

  const reopened = openSqliteCustody(path, pins);
  try {
    assert.equal(reopened.id, id);
    assert.equal(reopened.snapshot().writer, "sv_next");
    const staged = reopened.snapshot();
    assert.equal(staged.serial, 5);
    assert.equal(staged.freeze, "intent");
    reopened.change(staged, { kind: "acknowledge-freeze", head: staged.head });
  } finally {
    reopened.close();
  }
  const backup = join(dir, "backup.sqlite");
  copyFileSync(path, backup);
  const copy = openSqliteCustody(backup, pins);
  try {
    assert.equal(copy.id, id);
    assert.equal(copy.snapshot().freeze, "frozen");
    assert.equal(copy.snapshot().serial, 6);
  } finally {
    copy.close();
  }
  console.log("Custody identity survived handoff and restart. Substituted journals were refused.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
