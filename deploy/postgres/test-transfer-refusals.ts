// Disposable cluster only. Compare the complete stored histories and slots
// before and after each refusal, including rows visible only to the owner.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { printNote, readNote } from "../../tests/reference/log.ts";
import { openPostgresRecordingStore as open, transaction } from "./format2.ts";
import { transferWriter } from "./transfer.ts";
import {
  before,
  body,
  connect,
  evidence,
  install,
  key,
  pins,
  reissueNote,
  signed,
  socket,
} from "./transfer-fixture.ts";

const source = "sv_source";
const destination = "sv_destination";
const occupied = "sv_occupied";
const vacant = "sv_vacant";
const guarded = "sv_guarded";
const owner = connect("sv_owner");
const original = connect(source);
const next = connect(destination);
const other = connect(occupied);
const prefix = await openPrefix(join(socket, "transfer.sqlite"), pins, before);

async function snapshot(retained = prefix) {
  const tables = ["election", "history", "slots", "frozen", "journal"];
  const rows = [];
  for (const name of tables) {
    const result = await owner.query<Record<string, unknown>>(
      `SELECT * FROM sv_format2.${name} t ORDER BY to_jsonb(t)`,
    );
    rows.push(result.rows);
  }
  return { rows, retained: await retained.state() };
}
async function refused(action: () => Promise<unknown>, reason: RegExp, retained = prefix) {
  const prior = await snapshot(retained);
  await assert.rejects(action, reason);
  assert.deepEqual(await snapshot(retained), prior);
}
function move(from: string, to: string) {
  return transferWriter(owner, pins, from, to, prefix);
}

// Even an exact retained tip cannot coordinate the independent authority.
// Check opening, pending reservation and acknowledged extension separately.
async function guardedTransfer() {
  const pool = connect(guarded);
  const retained = await openPrefix(join(socket, "guarded-prefix.sqlite"), pins, before);
  const head = await retained.read();
  const authority = openSqliteCustody(join(socket, "guarded.sqlite"), pins, {
    writer: guarded,
    head,
  });
  async function stopped() {
    const saved = authority.snapshot();
    await refused(
      () => transferWriter(owner, pins, guarded, destination, retained),
      /custody-unsupported/,
      retained,
    );
    assert.deepEqual(authority.snapshot(), saved);
  }
  try {
    const primary = await open(pool, pins, before, { writer: guarded, authority });
    const store = withRetention(primary, pins, retained);
    try {
      await stopped();
      await assert.rejects(
        store.reissue(head, body, key, async () => {
          throw Error("witness-offline");
        }),
        /witness-offline/,
      );
      assert(authority.snapshot().pending);
      await stopped();
      await store.resume(signed(reissueNote));
      assert.equal(authority.snapshot().pending, null);
      assert.deepEqual((await retained.read()).history, evidence);
      await stopped();
    } finally {
      store.close();
    }
  } finally {
    authority.close();
    retained.close();
    await pool.end();
  }
}

// Isolate the retirement fence on the second election, which has only its
// opening history. Queue the login before moving that history so the lock
// statement starts with a snapshot in which the writer is still active.
async function queuedRetirement() {
  const login = await other.connect();
  try {
    const { rows } = await login.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const pid = rows[0]?.pid;
    assert(pid);
    const { waiting } = await transaction(owner, async (client) => {
      const scope = "tenant=$1 AND definition=$2 AND code=$3";
      const args = [occupied, pins.definition, pins.election];
      const locked = await client.query(
        `SELECT 1 FROM sv_format2.election WHERE ${scope} FOR UPDATE`,
        args,
      );
      assert.equal(locked.rowCount, 1);
      const lock = login.query("SELECT sv_format2.lock_election($1,$2)", [
        pins.definition,
        pins.election,
      ]);
      // Observe early failures immediately, then check the exact error after commit.
      void lock.catch(() => {});
      // Fail before the fixture's ten-second PostgreSQL lock timeout.
      const deadline = performance.now() + 5000;
      for (;;) {
        const blocked = await client.query(
          "SELECT 1 WHERE pg_backend_pid() = ANY(pg_blocking_pids($1))",
          [pid],
        );
        if (blocked.rowCount === 1) break;
        assert(performance.now() < deadline, "writer did not queue behind election lock");
        await wait(10);
      }
      await client.query(
        "INSERT INTO sv_format2.election(tenant,definition,code,custody) VALUES($1,$2,$3,'ordinary')",
        [vacant, pins.definition, pins.election],
      );
      const moved = await client.query(`UPDATE sv_format2.history SET tenant=$4 WHERE ${scope}`, [
        ...args,
        vacant,
      ]);
      assert.equal(moved.rowCount, 1);
      return { waiting: lock };
    });
    await assert.rejects(waiting, /writer-retired/);
  } finally {
    login.release(true);
  }
}

try {
  await install(owner, source, destination, occupied, vacant, guarded);
  await guardedTransfer();
  // Retained public evidence alone cannot replace a missing primary.
  await refused(() => move(source, destination), /wrong-election/);
  const current = await open(original, pins, before);
  const separate = await open(other, pins, before);
  try {
    // An unmarked legacy source cannot be assumed to have been ordinary.
    await owner.query("ALTER TABLE sv_format2.election RENAME COLUMN custody TO old_marker");
    try {
      await refused(() => move(source, destination), /custody-unsupported/);
    } finally {
      await owner.query("ALTER TABLE sv_format2.election RENAME COLUMN old_marker TO custody");
    }
    const opening = await current.head();
    const change = await current.reissue(opening, body, key, signed(reissueNote));
    assert(change.history.equals(evidence));
    const latest = await current.head();
    // Even a valid prefix of the primary is too old to authorize a handoff.
    await refused(() => move(source, destination), /stale-prefix/);
    await prefix.retain(evidence);
    await refused(() => move(source, occupied), /election-exists/);
    await owner.query("CREATE ROLE sv_ungranted LOGIN");
    for (const role of [source, "sv_owner", "sv_ungranted", "sv_missing"])
      await refused(() => move(source, role), /invalid-tenant/);
    await refused(() => transferWriter(original, pins, source, destination, prefix), /not-owner/);
    await refused(
      () =>
        transferWriter(owner, pins, source, destination, {
          async state() {
            return { ...latest, size: latest.size - 1, frozen: false };
          },
        }),
      /stale-prefix/,
    );

    // Another valid ordering of signatures authenticates the same root.
    // The handoff still requires the exact independently held bytes.
    const { text, lines } = readNote(reissueNote);
    const reordered = Buffer.from(evidence);
    const offset = reordered.indexOf(reissueNote);
    assert(offset >= 0);
    Buffer.from(printNote({ text, lines: lines.toReversed() })).copy(reordered, offset);
    assert(!reordered.equals(evidence));
    await refused(
      () =>
        transferWriter(owner, pins, source, destination, {
          async state() {
            return { ...latest, history: reordered, frozen: false };
          },
        }),
      /stale-prefix/,
    );

    // Identical history cannot authorize a handoff across a lost freeze.
    // Check both an interrupted retention and a restored, open primary.
    await current.freeze(latest);
    await refused(() => move(source, destination), /stale-prefix/);
    await prefix.freeze(latest);
    const removed = await owner.query("DELETE FROM sv_format2.frozen WHERE tenant=$1", [source]);
    assert.equal(removed.rowCount, 1);
    await refused(() => move(source, destination), /stale-prefix/);
    await current.freeze(latest);

    // A freeze inconsistent with the verified head cannot move.
    const setRoot = (root: string) =>
      owner.query("UPDATE sv_format2.frozen SET root=$1 WHERE tenant=$2", [root, source]);
    await setRoot(opening.root);
    await refused(() => move(source, destination), /damaged-history/);
    await setRoot(latest.root);

    // The tip still matches, but the restored freeze belongs to a guarded close.
    await owner.query(
      "UPDATE sv_format2.frozen SET close_id=repeat('a',64),history_digest=encode(sha256($2),'hex') WHERE tenant=$1",
      [source, evidence],
    );
    await refused(() => move(source, destination), /damaged-history/);
    await owner.query(
      "UPDATE sv_format2.frozen SET close_id=NULL,history_digest=NULL WHERE tenant=$1",
      [source],
    );

    // Force an error after the move has begun. No destination or partial
    // history may survive, and the source must still own its frozen slot.
    await owner.query(`
      CREATE FUNCTION public.stop_move() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'interrupted-transfer'; END
      $$;
      CREATE TRIGGER stop_move BEFORE UPDATE ON sv_format2.slots
        FOR EACH ROW EXECUTE FUNCTION public.stop_move()
    `);
    try {
      await refused(() => move(source, destination), /interrupted-transfer/);
    } finally {
      await owner.query(
        "DROP TRIGGER stop_move ON sv_format2.slots; DROP FUNCTION public.stop_move()",
      );
    }
    assert.deepEqual(await separate.head(), opening);
    assert.deepEqual(await current.head(), latest);
    await assert.rejects(open(next, pins), /wrong-election/);

    const transferred = await move(source, destination);
    assert.deepEqual(transferred, { size: latest.size, root: latest.root });
    const successor = await open(next, pins);
    try {
      // An existing connection and a fresh provision must both remain fenced.
      await refused(() => current.head(), /writer-retired/);
      await refused(() => move(source, vacant), /writer-retired/);
      await refused(() => open(original, pins, before), /election-exists/);
      await refused(() => move(destination, source), /election-exists/);
      assert.deepEqual(await successor.head(), latest);
      assert.deepEqual(await separate.head(), opening);
      await queuedRetirement();
    } finally {
      successor.close();
    }
  } finally {
    current.close();
    separate.close();
  }
} finally {
  prefix.close();
  await Promise.all([owner.end(), original.end(), next.end(), other.end()]);
}
console.log(
  "Writer handoff refused guarded, unmarked, missing, stale, occupied and retired assignments without changing poll state.",
);
