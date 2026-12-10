// Disposable cluster only. The owner drives the database clock independently
// of the transaction waiting for a row lock. No process supplies a timestamp.
import assert from "node:assert/strict";
import { join } from "node:path";
import type { Pool } from "pg";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import { checkWindow } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { connect, install, socket, unexpected } from "./transfer-fixture.ts";
import { transferWriter } from "./transfer.ts";

const source = "sv_waiting";
const destination = "sv_next";
const owner = connect("sv_owner");
const regular = connect("sv_regular");
const writer = connect(source);
const raw = connect("sv_raw");
const blocker = connect("sv_raw");
const next = connect(destination);

async function setTime(now: number) {
  await owner.query("UPDATE sv_format2.test_clock SET seconds=$1", [now]);
}

async function waitForBlock(pid: number) {
  const deadline = Date.now() + 5000;
  do {
    const result = await owner.query(
      "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))",
      [pid],
    );
    if (result.rowCount) return;
  } while (Date.now() < deadline);
  assert.fail("writer never waited for the election lock");
}

async function checkCutoff(pool: Pool) {
  const result = await pool.query("SELECT opens,closes,high FROM sv_format2.election");
  assert.deepEqual(result.rows, [{ opens: "100", closes: "200", high: "200" }]);
  assert.equal((await pool.query("SELECT 1 FROM sv_format2.slots")).rowCount, 0);
}

// Direct SQL calls have no independent retention. Keep their clock separate.
async function directChecks(election: PublicElection) {
  const { pins, history, reissue, replacement } = election;
  const scope = [pins.definition, pins.election];
  const store = await open(raw, pins, history);
  try {
    const head = await store.head();
    const reserve = "SELECT allowed FROM sv_format2.reserve($1,$2,$3,$4,$5)";
    const args = [...scope, head.size, reissue, replacement.credential];
    await assert.rejects(raw.query("UPDATE sv_format2.election SET high=0"), /permission denied/);
    await assert.rejects(raw.query("SELECT sv_format2.clock()"), /permission denied/);
    await setTime(99);
    assert.deepEqual((await raw.query(reserve, args)).rows, [{ allowed: false }]);
    await setTime(198);
    const stale = await raw.query(reserve, [
      ...scope,
      head.size + 1,
      reissue,
      replacement.credential,
    ]);
    assert.deepEqual(stale.rows, [{ allowed: false }]);
    const observed = await raw.query("SELECT high FROM sv_format2.election");
    assert.deepEqual(observed.rows, [{ high: "198" }]);
    await setTime(199);
    const freeze = await raw.query("SELECT allowed FROM sv_format2.freeze($1,$2,$3,$4)", [
      ...scope,
      head.size,
      head.root,
    ]);
    assert.deepEqual(freeze.rows, [{ allowed: false }]);

    // Keep the lock until PostgreSQL confirms the request is queued.
    const lock = await blocker.connect();
    try {
      await lock.query("BEGIN");
      const { rows } = await lock.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid FROM sv_format2.lock_election($1,$2)",
        scope,
      );
      const locked = rows[0];
      assert(locked);
      const denied = assert.rejects(
        store.reissue(head, reissue, replacement.credential, unexpected),
        /outside-window/,
      );
      try {
        await Promise.race([
          waitForBlock(locked.pid),
          denied.then(() => assert.fail("request skipped lock")),
        ]);
        await setTime(200);
      } finally {
        await lock.query("COMMIT");
        await denied;
      }
    } finally {
      lock.release(true);
    }
    await checkCutoff(raw);
    await setTime(150);
    assert.deepEqual((await raw.query(reserve, args)).rows, [{ allowed: false }]);
  } finally {
    store.close();
  }
}

async function retainedTransfer(election: PublicElection) {
  const { pins, history, reissue, replacement } = election;
  const prefix = await openPrefix(join(socket, "window.sqlite"), pins, history);
  const primary = await open(writer, pins, history);
  const store = withRetention(primary, pins, prefix);
  try {
    const head = await store.head();
    await setTime(200);
    // Even a refused attempt must retain the new time before committing.
    // Losing the clock store rolls back this transaction on the primary.
    const samples: number[][] = [];
    const offline = primary.withClock(async (prior, high) => {
      samples.push([prior, high]);
      if (high !== prior) throw Error("retention-offline");
    });
    await assert.rejects(
      offline.reissue(head, reissue, replacement.credential, unexpected),
      /retention-offline/,
    );
    assert.deepEqual(samples, [
      [0, 0],
      [0, 200],
    ]);
    assert.deepEqual((await writer.query("SELECT high FROM sv_format2.election")).rows, [
      { high: "0" },
    ]);

    await assert.rejects(
      store.reissue(head, reissue, replacement.credential, unexpected),
      /outside-window/,
    );
    await checkCutoff(writer);
    await setTime(150);

    // A different interval in the database must stop both reopen and handoff.
    await owner.query("UPDATE sv_format2.election SET closes=201 WHERE tenant=$1", [source]);
    await assert.rejects(open(writer, pins), /damaged-history/);
    await assert.rejects(
      transferWriter(owner, pins, source, destination, prefix),
      /damaged-history/,
    );
    await owner.query("UPDATE sv_format2.election SET closes=200 WHERE tenant=$1", [source]);
    // Matching witnessed bytes alone cannot establish the cutoff. A new
    // retention file has the same head but has never seen the DB clock.
    await assert.rejects(
      transferWriter(owner, pins, source, destination, { state: () => prefix.state() }),
      /stale-prefix/,
    );
    const earlier = await openPrefix(join(socket, "earlier.sqlite"), pins, history);
    try {
      await assert.rejects(
        transferWriter(owner, pins, source, destination, earlier),
        /stale-prefix/,
      );
    } finally {
      earlier.close();
    }
    await checkCutoff(writer);
    await transferWriter(owner, pins, source, destination, prefix);
    await assert.rejects(store.head(), /writer-retired/);
    await checkCutoff(next);
    const moved = withRetention(await open(next, pins), pins, prefix);
    try {
      await assert.rejects(
        moved.reissue(head, reissue, replacement.credential, unexpected),
        /outside-window/,
      );
      await setTime(200);
      await moved.freeze(head);
    } finally {
      moved.close();
    }
  } finally {
    store.close();
    prefix.close();
  }
}

try {
  await install(owner, "sv_regular", "sv_raw", source, destination);
  await owner.query(`
    CREATE TABLE sv_format2.test_clock (seconds bigint NOT NULL);
    INSERT INTO sv_format2.test_clock VALUES (0);
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT seconds FROM sv_format2.test_clock $$;
  `);
  const election = await checkWindow((pins, initial) => open(regular, pins, initial), setTime);
  await directChecks(election);
  await retainedTransfer(election);
  console.log(
    "PostgreSQL: scheduled admission, pending drain, database lock cutoff and writer transfer",
  );
} finally {
  await Promise.all([
    owner.end(),
    regular.end(),
    raw.end(),
    writer.end(),
    blocker.end(),
    next.end(),
  ]);
}
