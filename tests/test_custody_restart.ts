// A second authority can have exactly the same election and state. Only the
// durable journal identifier distinguishes it from the one originally bound.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";

const { pin, election, view } = amendedFixture();
const pins = { definition: pin, election };
const { evidence, submission, changedEvidence } = draftFixture();
const head = await verifyHead(pins, evidence);
const reservation = { position: head.size, payload: submission, credential: Buffer.alloc(0) };
const [, body, key] = item(view.replacements, 0);
const writer = "sv_first";
const dir = mkdtempSync(join(tmpdir(), "sv-custody-restart-"));
const path = join(dir, "guarded.sqlite");
const journal = join(dir, "authority.sqlite");
const mismatch = { message: "custody-mismatch" };
const unsupported = { message: "custody-unsupported" };
let unexpectedCalls = 0;
function unexpected(): never {
  unexpectedCalls++;
  throw Error("unexpected signer");
}
const operators = {
  witness: unexpected,
  voting: unexpected,
  canvass: unexpected,
  count: unexpected,
};
function reopen(file: string, binding?: CustodyBinding) {
  return openRecordingStore(file, pins, undefined, undefined, binding);
}

async function guarded() {
  const original = openSqliteCustody(journal, pins, { writer, head });
  const other = openSqliteCustody(join(dir, "other.sqlite"), pins, { writer, head });
  assert.notEqual(original.id, other.id);
  try {
    const binding = { writer, authority: original };
    await assert.rejects(
      openRecordingStore(join(dir, "wrong.sqlite"), pins, evidence, undefined, {
        ...binding,
        writer: "another",
      }),
      mismatch,
    );
    const created = await openRecordingStore(path, pins, evidence, undefined, binding);
    created.close();
  } finally {
    original.close();
  }
  const db = new DatabaseSync(path);
  const version = () => db.prepare("PRAGMA data_version").get()?.["data_version"];
  try {
    for (const stage of ["empty", "pending", "acknowledged"]) {
      const authority = openSqliteCustody(journal, pins);
      const binding = { writer, authority };
      try {
        assert.equal(
          db.prepare("SELECT custody_id FROM election").get()?.["custody_id"],
          authority.id,
        );
        const before = authority.snapshot();
        assert.deepEqual(other.snapshot(), before);
        const revision = version();
        await assert.rejects(reopen(path), mismatch);
        await assert.rejects(reopen(path, { writer, authority: other }), mismatch);
        await assert.rejects(reopen(path, { writer: "sv_other", authority }), mismatch);
        await assert.rejects(
          reopen(path, { writer, authority: { ...authority, id: "invalid" } }),
          /invalid-custody/,
        );
        assert.equal(version(), revision);
        assert.deepEqual(authority.snapshot(), before);
        assert.deepEqual(other.snapshot(), before);

        const store = await reopen(path, binding);
        try {
          const current = await store.head();
          await assert.rejects(store.freeze(current), unsupported);
          await assert.rejects(store.finalize(current, operators, "rehearsal"), unsupported);
          // Change the marker behind an existing handle. An exact retry,
          // pending recovery and a read must all recheck it under the lock.
          db.prepare("UPDATE election SET custody_id=?").run(other.id);
          await assert.rejects(store.head(), mismatch);
          await assert.rejects(store.resume(unexpected), mismatch);
          await assert.rejects(store.recoverPoll(evidence, body, key, unexpected), mismatch);
          await assert.rejects(store.record(head, submission, unexpected), mismatch);
          assert.equal(version(), revision);
          assert.deepEqual(authority.snapshot(), before);
          db.prepare("UPDATE election SET custody_id=?").run(authority.id);

          if (stage === "empty") {
            await assert.rejects(
              store.record(head, submission, async () => {
                throw Error("offline");
              }),
              /offline/,
            );
            other.change(before, { kind: "reserve", reservation });
            await assert.rejects(
              openRecordingStore(join(dir, "not-empty.sqlite"), pins, evidence, undefined, binding),
              mismatch,
            );
          } else if (stage === "pending") {
            const receipt = await store.resume(async () => view.rules.note);
            assert.deepEqual(receipt?.history, changedEvidence);
            const { winner } = authority.snapshot();
            assert(winner);
            const chosen = other.change(before, { kind: "retain", reservation, winner });
            other.change(chosen, {
              kind: "acknowledge",
              reservation,
              head: await verifyHead(pins, changedEvidence),
            });
          } else {
            const retry = await store.record(head, submission, unexpected);
            assert.deepEqual(retry.history, changedEvidence);
            authority.change(before, { kind: "fence" });
            await assert.rejects(reopen(path, binding), mismatch);
            await assert.rejects(store.record(head, submission, unexpected), mismatch);
          }
        } finally {
          store.close();
        }
      } finally {
        authority.close();
      }
    }
  } finally {
    db.close();
    other.close();
  }
}

function closeFields(id: string) {
  return {
    ledger_id: "ab".repeat(32),
    reservation_id: id,
    definition: pin,
    code: election,
    size: head.size,
    root: head.root,
    history_digest: createHash("sha256").update(evidence).digest("hex"),
  };
}

// A backup can restore the mode and close binding from different points.
async function mixedRestore() {
  const file = join(dir, "mixed.sqlite");
  const authority = openSqliteCustody(join(dir, "mixed-authority.sqlite"), pins, { writer, head });
  const binding = { writer, authority };
  const store = await openRecordingStore(file, pins, evidence, undefined, binding);
  const db = new DatabaseSync(file);
  try {
    const fields = closeFields(authority.id);
    const populate = db.prepare(`UPDATE close_binding SET
      (ledger_id,reservation_id,definition,code,size,root,history_digest)=(?,?,?,?,?,?,?)`);
    for (const column of Object.keys(fields)) {
      populate.run(...Object.values(fields));
      db.exec(`UPDATE close_binding SET ${column}=NULL`);
      await assert.rejects(reopen(file, binding), mismatch);
      await assert.rejects(store.head(), mismatch);
    }
    populate.run(...Object.values(fields));
    db.exec("UPDATE election SET custody_id='ordinary'");
    await assert.rejects(reopen(file), mismatch);
  } finally {
    db.close();
    store.close();
    authority.close();
  }
}

async function versions() {
  const file = join(dir, "versions.sqlite");
  (await openRecordingStore(file, pins, evidence)).close();
  const db = new DatabaseSync(file);
  try {
    for (const version of [0, 1, 3]) {
      db.exec(`PRAGMA user_version=${version}`);
      await assert.rejects(reopen(file), mismatch);
    }
    db.exec("PRAGMA user_version=2; DELETE FROM close_binding");
    await assert.rejects(reopen(file), mismatch);
    db.exec("DROP TABLE close_binding");
    await assert.rejects(reopen(file), mismatch);
    // An actual v1 file remains writable without automatic schema changes.
    db.exec("PRAGMA user_version=1");
    const legacy = await reopen(file);
    try {
      assert.deepEqual((await legacy.freeze(head)).history, evidence);
    } finally {
      legacy.close();
    }
    assert.equal(db.prepare("PRAGMA user_version").get()?.["user_version"], 1);
    assert.equal(
      db.prepare("SELECT 1 FROM sqlite_schema WHERE name='close_binding'").get(),
      undefined,
    );
  } finally {
    db.close();
  }
}

async function ordinary() {
  const file = join(dir, "ordinary.sqlite");
  const authority = openSqliteCustody(join(dir, "unused.sqlite"), pins, { writer, head });
  const store = await openRecordingStore(file, pins, evidence);
  const db = new DatabaseSync(file);
  try {
    const before = authority.snapshot();
    assert.equal(db.prepare("SELECT custody_id FROM election").get()?.["custody_id"], "ordinary");
    await assert.rejects(reopen(file, { writer, authority }), mismatch);
    db.prepare("UPDATE election SET custody_id=?").run(authority.id);
    await assert.rejects(store.record(head, submission, unexpected), mismatch);
    await assert.rejects(store.freeze(head), mismatch);
    assert.deepEqual(authority.snapshot(), before);
    db.exec("UPDATE election SET custody_id='ordinary'");
    for (const [column, value] of Object.entries(closeFields(authority.id))) {
      db.prepare(`UPDATE close_binding SET ${column}=?`).run(value);
      await assert.rejects(reopen(file), mismatch);
      await assert.rejects(store.freeze(head), mismatch);
      db.exec(`UPDATE close_binding SET ${column}=NULL`);
    }
    assert.equal((await store.state()).frozen, false);
    assert.deepEqual((await store.freeze(head)).history, evidence);
    // Neither the mode column nor the schema version alone marks a writable database.
    db.exec("PRAGMA user_version=0");
    await assert.rejects(reopen(file), mismatch);
    // Restore the pre-custody table. The current table also has a schedule
    // constraint that refers to custody_id, so it cannot lose that column alone.
    db.exec(`
      BEGIN;
      DROP TABLE close_binding;
      ALTER TABLE election RENAME TO current_election;
      CREATE TABLE election (
        id INTEGER PRIMARY KEY CHECK(id=1), definition TEXT NOT NULL, code TEXT NOT NULL,
        high INTEGER NOT NULL CHECK(high >= 0)
      ) STRICT;
      INSERT INTO election SELECT id,definition,code,high FROM current_election;
      DROP TABLE current_election;
      PRAGMA user_version=1;
      COMMIT;
    `);
    await assert.rejects(reopen(file), mismatch);
    db.exec("PRAGMA user_version=0");
    await assert.rejects(reopen(file), mismatch);
    await assert.rejects(reopen(file, { writer, authority }), mismatch);
    assert.deepEqual(authority.snapshot(), before);
  } finally {
    db.close();
    store.close();
    authority.close();
  }
}

try {
  await guarded();
  await ordinary();
  await mixedRestore();
  await versions();
  assert.equal(unexpectedCalls, 0);
  console.log(
    "SQLite restart required the original active custody journal at every reservation stage.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
