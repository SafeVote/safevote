// Run only under deploy/test-postgres.sh. Drop a dedicated test database,
// leaving the independently stored prefix and an empty second database.
import assert from "node:assert/strict";
import { join } from "node:path";
import { Pool } from "pg";
import { openPrefix, readFrozenPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { grantFormat2, openPostgresRecordingStore as open } from "./format2.ts";
import { replayPoll } from "./replay.ts";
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
  submission,
} from "./transfer-fixture.ts";

const source = "sv_source";
const destination = "sv_destination";
const owner = connect("sv_owner");
const backup = connect(destination);
function primary(user: string, database = "sv_loss") {
  // Release each connection after use. The same pool must attempt a new
  // connection after the database disappears, without a forced disconnect.
  return new Pool({ host: socket, port: 5432, database, user, ssl: false, maxUses: 1 });
}
const writer = primary(source);
let calls = 0;
async function noSigning(): Promise<never> {
  calls++;
  throw Error("unexpected-signature");
}

const noKeys = { voting: noSigning, canvass: noSigning, count: noSigning, witness: noSigning };

async function losePrimary(path: string, phase: "pending" | "frozen") {
  await owner.query("CREATE DATABASE sv_loss");
  const migration = primary("sv_owner");
  try {
    await install(migration);
    await grantFormat2(migration, source);
    await grantFormat2(migration, destination);
  } finally {
    await migration.end();
  }
  const prefix = await openPrefix(path, pins, before);
  const store = withRetention(await open(writer, pins, before), pins, prefix);
  try {
    const first = await store.head();
    if (phase === "frozen") await owner.query("CREATE DATABASE sv_earlier TEMPLATE sv_loss");
    const change = await store.reissue(first, body, key, signed(reissueNote));
    const acknowledged = {
      size: first.size + 1,
      root: change.root,
      history: evidence,
      frozen: false,
    };
    assert.deepEqual(change.history, evidence);
    assert.deepEqual(await prefix.state(), acknowledged);

    if (phase === "frozen") {
      // This backup has the original opening, slots and exact acknowledged
      // head. Only the freeze will be missing when the primary is lost.
      await owner.query("CREATE DATABASE sv_unfrozen TEMPLATE sv_loss");
      const tip = await store.freeze(acknowledged);
      assert.deepEqual(await readFrozenPrefix(path, pins), tip);
      assert.equal((await writer.query("SELECT 1 FROM sv_format2.journal")).rowCount, 0);
      await assert.rejects(replayPoll(writer, pins, tip.history), /journal-incomplete/);
    } else {
      // Losing the witness leaves a committed reservation. A retained copy
      // looks exactly as it did before anyone submitted this next ballot.
      await assert.rejects(
        store.record(acknowledged, submission, async () => {
          throw Error("witness-offline");
        }),
        /witness-offline/,
      );
      const slots = await writer.query(
        "SELECT position, note IS NULL AS pending FROM sv_format2.slots ORDER BY position",
      );
      assert.deepEqual(slots.rows, [
        { position: first.size, pending: false },
        { position: acknowledged.size, pending: true },
      ]);
      assert.deepEqual(await prefix.state(), acknowledged);
    }
    await owner.query("DROP DATABASE sv_loss");
    const absent = { code: "3D000" }; // PostgreSQL invalid_catalog_name
    await assert.rejects(open(writer, pins), absent);
    await assert.rejects(store.recoverPoll(before, body, key, noSigning), absent);
    await assert.rejects(store.reissue(first, body, key, noSigning), absent);
    await assert.rejects(store.record(acknowledged, submission, noSigning), absent);
    await assert.rejects(store.resume(noSigning), absent);
    await assert.rejects(store.finalize(acknowledged, noKeys, noSigning), absent);
    await assert.rejects(replayPoll(writer, pins, acknowledged.history), absent);
    return acknowledged;
  } finally {
    store.close();
    prefix.close();
  }
}

async function pendingLoss() {
  const path = join(socket, "pending.sqlite");
  const acknowledged = await losePrimary(path, "pending");
  const prefix = await openPrefix(path, pins);
  try {
    assert.deepEqual(await prefix.state(), acknowledged);
    await assert.rejects(readFrozenPrefix(path, pins), /stale-prefix/);
    await assert.rejects(open(backup, pins), /wrong-election/);
    await assert.rejects(
      transferWriter(owner, pins, source, destination, prefix),
      /wrong-election/,
    );
    assert.equal((await owner.query("SELECT 1 FROM sv_format2.election")).rowCount, 0);

    // Model two incomplete backups with existing test-only logins. Neither
    // is a promotion path. No new writer may infer its opening from the tip.
    for (const [login, history, reason] of [
      [source, before, /stale-prefix/],
      [destination, acknowledged.history, /wrong-opening/],
    ] as const) {
      const pool = connect(login);
      try {
        const candidate = withRetention(await open(pool, pins, history), pins, prefix);
        try {
          await assert.rejects(candidate.recoverPoll(before, body, key, noSigning), reason);
          await assert.rejects(replayPoll(pool, pins, acknowledged.history), /not-frozen/);
          assert.equal((await pool.query("SELECT 1 FROM sv_format2.slots")).rowCount, 0);
        } finally {
          candidate.close();
        }
      } finally {
        await pool.end();
      }
    }
    assert.deepEqual(await prefix.state(), acknowledged);
    assert.equal(calls, 0);
  } finally {
    prefix.close();
  }
}

async function frozenLoss() {
  const path = join(socket, "frozen.sqlite");
  const acknowledged = await losePrimary(path, "frozen");
  const tip = await readFrozenPrefix(path, pins);
  assert.deepEqual({ ...tip, frozen: false }, acknowledged);
  const prefix = await openPrefix(path, pins);
  try {
    // These are physical copies taken before loss. Neither may silently
    // recreate the freeze, continue voting or request the first close.
    for (const database of ["sv_earlier", "sv_unfrozen"]) {
      const pool = primary(source, database);
      const migration = primary("sv_owner", database);
      try {
        const raw = await open(pool, pins);
        const candidate = withRetention(raw, pins, prefix);
        try {
          const restored = await raw.state();
          assert.equal(restored.frozen, false);
          assert.deepEqual(restored.history, database === "sv_earlier" ? before : tip.history);
          await assert.rejects(candidate.recoverPoll(before, body, key, noSigning), /stale-prefix/);
          await assert.rejects(candidate.record(restored, submission, noSigning), /stale-prefix/);
          await assert.rejects(candidate.finalize(tip, noKeys, noSigning), /stale-prefix/);
          await assert.rejects(
            transferWriter(migration, pins, source, destination, prefix),
            /stale-prefix/,
          );
          await assert.rejects(replayPoll(pool, pins, tip.history), /not-frozen/);
          assert.deepEqual(await raw.state(), restored);
          assert.equal((await pool.query("SELECT 1 FROM sv_format2.journal")).rowCount, 0);
        } finally {
          candidate.close();
        }
      } finally {
        await Promise.all([pool.end(), migration.end()]);
      }
    }
    assert.deepEqual(await prefix.state(), { ...tip, frozen: true });
    assert.equal(calls, 0);
  } finally {
    prefix.close();
  }
}

try {
  await install(owner, source, destination);
  await pendingLoss();
  await frozenLoss();
  console.log(
    "Primary loss before and after freeze preserved the retained evidence and refused new signing.",
  );
} finally {
  await Promise.all([owner.end(), writer.end(), backup.end()]);
}
