// Disposable cluster only. Interrupt each durable freeze boundary and
// reopen the PostgreSQL primary, SQLite authority and prefix independently.
import assert from "node:assert/strict";
import { join } from "node:path";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { verifyHead, type Head } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const owner = connect("sv_owner");
const writer = "sv_guarded";
const fencedWriter = "sv_fenced";
const restoredWriter = "sv_restored";
const { pins, history, reissue, replacement, operators } = await scheduledElection();
const opening = await verifyHead(pins, history);
const key = replacement.credential;
const scope = [pins.definition, pins.election];
const unsupported = /custody-unsupported/;
const mismatch = /custody-mismatch/;
let calls = 0;
function unexpected(): never {
  calls++;
  throw Error("unexpected-signer");
}

async function noClose(store: RecordingStore, head: Head) {
  const ops = { voting: unexpected, canvass: unexpected, count: unexpected, witness: unexpected };
  await assert.rejects(store.finalize(head, ops, unexpected), unsupported);
  assert.equal(calls, 0);
}

async function clock(second: number) {
  await owner.query("UPDATE sv_format2.test_clock SET seconds=$1", [second]);
}

async function poll(login: string, create = false) {
  const pool = connect(login);
  const authority = openSqliteCustody(
    join(socket, login + ".sqlite"),
    pins,
    create ? { writer: login, head: opening } : undefined,
  );
  const initial = create ? history : undefined;
  const prefix = await openPrefix(join(socket, login + "-prefix.sqlite"), pins, initial);
  const binding = { writer: login, authority };
  const raw = await open(pool, pins, initial, binding);
  const store = withRetention(raw, pins, prefix);
  async function check(
    phase: "open" | "intent" | "frozen",
    frozen: boolean,
    retained: boolean,
    high: number,
  ) {
    const state = authority.snapshot();
    assert.equal(state.freeze, phase);
    const tip = await prefix.state();
    assert.equal(tip.frozen, retained);
    assert.deepEqual(state.head, { size: tip.size, root: tip.root });
    assert(typeof prefix.retainClock === "function");
    await prefix.retainClock(high, high);
    const result = await pool.query(`SELECT high::integer,
      (SELECT count(*)::integer FROM sv_format2.journal) AS stages,
      (SELECT count(*)::integer FROM sv_format2.slots WHERE note IS NULL) AS pending
      FROM sv_format2.election`);
    assert.deepEqual(result.rows, [{ high, stages: 0, pending: Number(!!state.pending) }]);
    assert.deepEqual(
      (await pool.query("SELECT size,root FROM sv_format2.frozen")).rows,
      frozen ? [state.head] : [],
    );
    assert.equal(calls, 0);
  }
  async function close() {
    store.close();
    prefix.close();
    authority.close();
    await pool.end();
  }
  return { pool, binding, authority, prefix, raw, store, check, close };
}

async function drain() {
  const { pool, authority, raw, store, check, close } = await poll(writer, true);
  const direct = (id: string) =>
    pool.query("SELECT sv_format2.freeze_guarded($1,$2,$3,$4,$5)", [
      ...scope,
      opening.size,
      opening.root,
      id,
    ]);
  try {
    await assert.rejects(raw.freeze(opening), unsupported);
    await noClose(store, opening);
    await check("open", false, false, 0);
    await assert.rejects(store.freeze(opening), /still-open/);
    await check("open", false, false, 150);
    await assert.rejects(direct("ordinary"), mismatch);
    const wrong = (authority.id[0] === "f" ? "e" : "f") + authority.id.slice(1);
    await assert.rejects(direct(wrong), mismatch);
    await assert.rejects(direct(authority.id), /still-open/);
    await assert.rejects(
      store.reissue(opening, reissue, key, async () => {
        throw Error("witness-offline");
      }),
      /witness-offline/,
    );
    await clock(200);
    await assert.rejects(store.freeze(opening), /recording-pending/);
    await check("open", false, false, 200);
    assert(authority.snapshot().pending);
    await assert.rejects(direct(authority.id), /recording-pending/);
    const result = await store.resume(async (message) => operators.witness(message));
    assert(result && "handle" in result);
    const tip = await store.head();
    assert.deepEqual(tip.history, result.history);
    await assert.rejects(store.freeze(opening), /stale-head/);
    await assert.rejects(direct(authority.id), /stale-head/);
    assert.deepEqual(
      (await pool.query("SELECT allowed FROM sv_format2.observe_window($1,$2,true)", scope)).rows,
      [{ allowed: true }],
    );
    await check("open", false, false, 200);

    // The deferred failure leaves only the independently saved intent.
    await owner.query(`CREATE FUNCTION sv_format2.fail_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'lost-primary-commit'; END $$;
      CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON sv_format2.frozen
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sv_format2.fail_freeze()`);
    try {
      await assert.rejects(store.freeze(tip), /lost-primary-commit/);
    } finally {
      await owner.query("DROP TRIGGER interrupt ON sv_format2.frozen");
    }
    await check("intent", false, false, 200);
    return tip;
  } finally {
    await close();
  }
}

async function interrupted(tip: Head) {
  // Intent binds the already committed cutoff. No retry needs a new sample.
  await clock(100);
  for (const fault of ["before", "after"]) {
    const after = fault === "after";
    const { authority, raw, prefix, store, check, close } = await poll(writer);
    try {
      const intent = authority.snapshot();
      assert.equal((await store.state()).frozen, after);
      await check("intent", after, false, 200);
      await assert.rejects(
        store.recoverPoll(history, reissue, key, unexpected),
        after ? /stale-prefix/ : /recording-frozen/,
      );
      await assert.rejects(store.reissue(opening, reissue, key, unexpected), /recording-frozen/);
      await assert.rejects(store.freeze(opening), /stale-head/);
      await noClose(store, tip);
      const broken = withRetention(raw, pins, {
        ...prefix,
        async freeze(head) {
          if (after) await prefix.freeze(head);
          throw Error("prefix-unavailable");
        },
      });
      await assert.rejects(broken.freeze(tip), /prefix-unavailable/);
      assert.deepEqual(authority.snapshot(), intent);
      await check("intent", true, after, 200);
    } finally {
      await close();
    }
  }
}

async function acknowledge(tip: Head & { history: Buffer }) {
  const { store, authority, check, close } = await poll(writer);
  try {
    const intent = authority.snapshot();
    await check("intent", true, true, 200);
    await assert.rejects(store.recoverPoll(history, reissue, key, unexpected), mismatch);
    assert.deepEqual(authority.snapshot(), intent);
    assert.deepEqual(await store.freeze(tip), tip);
    await check("frozen", true, true, 200);
    assert.equal(authority.snapshot().serial, intent.serial + 1);
  } finally {
    await close();
  }

  const reopened = await poll(writer);
  try {
    const saved = reopened.authority.snapshot();
    assert.deepEqual(await reopened.store.freeze(tip), tip);
    await assert.rejects(
      reopened.store.reissue(opening, reissue, key, unexpected),
      /recording-frozen/,
    );
    const recover = () => reopened.store.recoverPoll(history, reissue, key, unexpected);
    const restored = await recover();
    assert.equal(restored.frozen, true);
    assert.deepEqual(restored.head, tip);
    assert.deepEqual(restored.replacement?.result.history, tip.history);
    await noClose(reopened.store, tip);
    assert.deepEqual(reopened.authority.snapshot(), saved);
    await reopened.check("frozen", true, true, 200);
    // Roll back only the primary marker. Never reconstruct it from either copy.
    await owner.query("DELETE FROM sv_format2.frozen WHERE tenant=$1", [writer]);
    await assert.rejects(recover(), mismatch);
    await assert.rejects(reopened.store.freeze(tip), mismatch);
    await assert.rejects(open(reopened.pool, pins, undefined, reopened.binding), mismatch);
    await reopened.check("frozen", false, true, 200);
  } finally {
    await reopened.close();
  }
}

async function afterRetention(fence: boolean) {
  await clock(200);
  const { raw, prefix, authority, store, pool, binding, check, close } = await poll(
    fence ? fencedWriter : restoredWriter,
    true,
  );
  try {
    // The marker is durable, but custody has not acknowledged it yet.
    const disrupted = withRetention(raw, pins, {
      ...prefix,
      async freeze(head) {
        await prefix.freeze(head);
        if (!fence) throw Error("lost-retention-reply");
        authority.change(authority.snapshot(), { kind: "fence" });
      },
    });
    await assert.rejects(disrupted.freeze(opening), fence ? mismatch : /lost-retention-reply/);
    await check("intent", true, true, 200);
    if (fence) {
      assert(authority.snapshot().fenced);
      await assert.rejects(store.freeze(opening), mismatch);
      await assert.rejects(open(pool, pins, undefined, binding), mismatch);
    } else {
      // Even unacknowledged retention rules out an open primary at this head.
      await owner.query("DELETE FROM sv_format2.frozen WHERE tenant=$1", [restoredWriter]);
      await assert.rejects(store.freeze(opening), /stale-prefix/);
      await check("intent", false, true, 200);
    }
  } finally {
    await close();
  }
}

try {
  await install(owner, writer, fencedWriter, restoredWriter);
  await owner.query(`CREATE TABLE sv_format2.test_clock(seconds bigint NOT NULL);
    INSERT INTO sv_format2.test_clock VALUES(150);
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT seconds FROM sv_format2.test_clock $$`);
  const tip = await drain();
  await interrupted(tip);
  await acknowledge(tip);
  await afterRetention(true);
  await afterRetention(false);
  console.log(
    "PostgreSQL checked guarded freeze across cutoff, interrupted commits, writer fence and primary rollback.",
  );
} finally {
  await owner.end();
}
