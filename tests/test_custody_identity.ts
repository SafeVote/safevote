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
const winner = {
  beforeDigest: "05".repeat(32),
  note: Buffer.of(1, 0, 2),
  head: { size: 13, root: "04".repeat(32) },
  historyDigest: "06".repeat(32),
};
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
    edit(previous, "PRAGMA user_version=6");
    assert.throws(() => openSqliteCustody(previous, pins), invalid);

    // Version five could hold the note, but not track the signer grants
    // needed to obtain it. A missing checkpoint is not a fresh round.
    const noSigner = join(dir, "pre-signer.sqlite");
    copyFileSync(path, noSigner);
    edit(
      noSigner,
      `ALTER TABLE custody DROP COLUMN signer_id;
      ALTER TABLE custody DROP COLUMN signer_revision;
      ALTER TABLE custody DROP COLUMN signer_digest;
      PRAGMA user_version=5`,
    );
    assert.throws(() => openSqliteCustody(noSigner, pins), invalid);
    edit(noSigner, "PRAGMA user_version=6");
    assert.throws(() => openSqliteCustody(noSigner, pins), invalid);

    // Version four had no independent copy of a chosen witness reply.
    // Changing only the advertised version cannot make it safe to reopen.
    const unguarded = join(dir, "pre-winner.sqlite");
    copyFileSync(noSigner, unguarded);
    edit(
      unguarded,
      `ALTER TABLE custody DROP COLUMN winner_before;
      ALTER TABLE custody DROP COLUMN winner_note;
      ALTER TABLE custody DROP COLUMN winner_root;
      ALTER TABLE custody DROP COLUMN winner_history;
      PRAGMA user_version=4`,
    );
    assert.throws(() => openSqliteCustody(unguarded, pins), invalid);
    edit(unguarded, "PRAGMA user_version=6");
    assert.throws(() => openSqliteCustody(unguarded, pins), invalid);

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
    let currentRound = promoted;
    for (let revision = 0; revision <= 5; revision++) {
      const next = { identity: "08".repeat(32), revision, digest: String(revision).repeat(64) };
      currentRound = first.change(currentRound, { kind: "checkpoint", reservation, next });
      assert.deepEqual(currentRound.signer, next);
    }
    const chosen = first.change(currentRound, { kind: "retain", reservation, winner });
    assert.deepEqual(chosen.signer, currentRound.signer);
    assert.equal(chosen.serial, promoted.serial);
    const next = winner.head;
    const peer = openSqliteCustody(path, pins);
    let done;
    try {
      assert.deepEqual(peer.snapshot(), chosen);
      done = first.change(chosen, { kind: "acknowledge", reservation, head: next });
      assert.deepEqual(peer.snapshot(), done);
    } finally {
      peer.close();
    }
    assert.deepEqual(done.winner, winner);
    assert.equal(done.signer, null);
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
    assert.deepEqual(staged.winner, winner);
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
    assert.deepEqual(copy.snapshot().winner, winner);
    const closePin = {
      id: "07".repeat(32),
      reservationId: id,
      head: winner.head,
      pins,
      historyDigest: winner.historyDigest,
    };
    assert.throws(
      () => copy.bindClose({ ...closePin, historyDigest: winner.beforeDigest }, false),
      mismatch,
    );
    assert.equal(copy.closeBinding(), null);
    copy.bindClose(closePin, false);
    copy.bindClose(closePin, true);
    assert.deepEqual(copy.closeBinding(), { binding: closePin, acknowledged: true });
    const fenced = copy.change(copy.snapshot(), { kind: "fence" });
    assert.deepEqual(fenced.winner, winner);
    assert.deepEqual(copy.snapshot(), fenced);
  } finally {
    copy.close();
  }
  console.log("Custody identity survived handoff and restart. Substituted journals were refused.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
