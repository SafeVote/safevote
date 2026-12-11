// Disposable PostgreSQL owner injects failures and restores older rows.
// Only the ordinary writer login drives the retained recording store.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  prepareCanvassClose,
  prepareVotingClose,
  type SignedRow,
} from "../../remote/format2/close.ts";
import { closeContext } from "../../remote/format2/finalize.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const { pins, history, operators } = await scheduledElection();
const head = await verifyHead(pins, history);
const digest = createHash("sha256").update(history).digest("hex");
const statement = await prepareVotingClose(pins, history);
const context = closeContext(pins, head, "external");
const freeze = {
  stage: "freeze",
  request: Buffer.concat([context, frame(Buffer.from("freeze")), frame(history)]),
  response: Buffer.of(1),
};
const writer = "sv_recorder_close";
const raceWriter = "sv_recorder_race";
const owner = connect("sv_owner");
const mismatch = { message: "custody-mismatch" };
const stale = { message: "stale-prefix" };
const disabled = { message: "custody-unsupported" };
let signatures = 0;
function unexpected(): never {
  throw Error("unexpected-signer");
}

function votingPair(signed: SignedRow) {
  return {
    request: Buffer.concat([context, frame(Buffer.from("voting")), frame(statement)]),
    response: Buffer.concat([frame(signed.entry), frame(signed.body)]),
  };
}

async function session(create = false, login = writer) {
  const pool = connect(login);
  const authority = openSqliteCustody(
    join(socket, login + "-reservation.sqlite"),
    pins,
    create ? { writer: login, head } : undefined,
  );
  const initial = create ? history : undefined;
  const prefix = await openPrefix(join(socket, login + "-prefix.sqlite"), pins, initial);
  const raw = await openPostgresRecordingStore(pool, pins, initial, { writer: login, authority });
  const store = withRetention(raw, pins, prefix);
  if (create) assert.deepEqual(await store.freeze(head), { ...head, history });
  const ledger = openSqliteCloseCustody(
    join(socket, login + "-close.sqlite"),
    pins,
    authority,
    create,
  );
  const { bindClose, prepareCanvass } = store;
  assert(bindClose && prepareCanvass);
  async function rows() {
    return (
      await pool.query<{ stage: string; request: Buffer; response: Buffer }>(
        "SELECT stage,request,response FROM sv_format2.journal ORDER BY stage",
      )
    ).rows;
  }
  async function close() {
    store.close();
    ledger.close();
    prefix.close();
    authority.close();
    await pool.end();
  }
  return { pool, authority, raw, store, ledger, bindClose, prepareCanvass, rows, close };
}

async function bind() {
  const { authority, ledger, pool, bindClose, prepareCanvass, rows, close } = await session(true);
  try {
    // Any later attempt to obtain a new clock sample would mask a cutoff bug.
    await owner.query(`CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE plpgsql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ BEGIN RAISE EXCEPTION 'clock-resampled'; END $$;
      CREATE TABLE sv_format2.unbound AS TABLE sv_format2.frozen`);
    await assert.rejects(prepareCanvass(head, ledger, "external", unexpected), mismatch);
    assert.equal(authority.closeBinding(), null);
    await bindClose(head, ledger);
    const expected = {
      id: ledger.id,
      reservationId: authority.id,
      head,
      pins,
      historyDigest: digest,
    };
    assert.deepEqual(authority.closeBinding(), { binding: expected, acknowledged: true });
    assert.deepEqual(
      (await pool.query("SELECT close_id,history_digest FROM sv_format2.frozen")).rows,
      [{ close_id: ledger.id, history_digest: digest }],
    );
    assert.deepEqual(await rows(), []);
    // Restore a real pre-binding image with exactly the same frozen head.
    // Leave independent custody at its acknowledged binding across restart.
    await owner.query(`DELETE FROM sv_format2.frozen;
      INSERT INTO sv_format2.frozen SELECT * FROM sv_format2.unbound`);
    return expected;
  } finally {
    await close();
  }
}

async function rollback() {
  const { pool, authority, ledger, bindClose, prepareCanvass, rows, close } = await session();
  try {
    const substitute = openSqliteCloseCustody(
      join(socket, "substitute.sqlite"),
      pins,
      authority,
      true,
    );
    try {
      assert.notEqual(substitute.id, ledger.id);
      for (const candidate of [ledger, substitute]) {
        await assert.rejects(bindClose(head, candidate), mismatch);
        await assert.rejects(prepareCanvass(head, candidate, "external", unexpected), mismatch);
      }
      assert.equal(substitute.snapshot().serial, 0);
    } finally {
      substitute.close();
    }
    assert.deepEqual(
      (await pool.query("SELECT close_id,history_digest FROM sv_format2.frozen")).rows,
      [{ close_id: null, history_digest: null }],
    );
    assert.equal(ledger.snapshot().serial, 0);
    assert.deepEqual(await rows(), []);
  } finally {
    await close();
  }
}

async function interrupt() {
  const { raw, authority, ledger, bindClose, prepareCanvass, rows, close } = await session();
  try {
    const substitute = openSqliteCloseCustody(join(socket, "substitute.sqlite"), pins, authority);
    try {
      await assert.rejects(bindClose(head, substitute), mismatch);
      await assert.rejects(prepareCanvass(head, substitute, "external", unexpected), mismatch);
    } finally {
      substitute.close();
    }
    // The same retained history and clock without the freeze marker cannot authorize signing.
    const incomplete = await openPrefix(join(socket, "open-prefix.sqlite"), pins, history);
    try {
      assert(typeof incomplete.retainClock === "function");
      await incomplete.retainClock(0, 225);
      const other = withRetention(raw, pins, incomplete);
      assert(other.prepareCanvass);
      await assert.rejects(other.prepareCanvass(head, ledger, "external", unexpected), stale);
    } finally {
      incomplete.close();
    }
    // A plausible marker at the correct head still needs the exact history digest.
    await owner.query("UPDATE sv_format2.frozen SET history_digest=repeat('0',64)");
    await assert.rejects(prepareCanvass(head, ledger, "external", unexpected), mismatch);
    await owner.query("UPDATE sv_format2.frozen SET history_digest=$1", [digest]);
    // A restored clock can be past the deadline and still lag retention.
    await owner.query("UPDATE sv_format2.election SET high=200");
    await assert.rejects(prepareCanvass(head, ledger, "external", unexpected), stale);
    await owner.query("UPDATE sv_format2.election SET high=225");
    assert.equal(ledger.snapshot().serial, 0);
    assert.deepEqual(await rows(), []);

    await owner.query(`CREATE FUNCTION sv_format2.lose_vote() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'lost-primary-commit'; END $$;
      CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON sv_format2.journal
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.stage='voting')
      EXECUTE FUNCTION sv_format2.lose_vote()`);
    let signed: SignedRow | undefined;
    try {
      await assert.rejects(
        prepareCanvass(head, ledger, "external", async (message) => {
          assert.equal(++signatures, 1);
          assert.deepEqual(message, statement);
          assert.deepEqual(await rows(), [freeze]);
          signed = await operators.voting(message);
          return signed;
        }),
        /lost-primary-commit/,
      );
    } finally {
      await owner.query("DROP TRIGGER interrupt ON sv_format2.journal");
    }
    assert(signed);
    const voting = votingPair(signed);
    const state = ledger.snapshot();
    assert(state.freeze?.acknowledged);
    assert.deepEqual(state.voting, { ...voting, acknowledged: false });
    assert.deepEqual(await rows(), [freeze]);
    return { voting, next: await prepareCanvassClose(pins, history, signed) };
  } finally {
    await close();
  }
}

async function recover({ voting, next }: Awaited<ReturnType<typeof interrupt>>) {
  const { pool, store, authority, ledger, prepareCanvass, rows, close } = await session();
  try {
    const prepare = () => prepareCanvass(head, ledger, "external", unexpected);
    const retained = ledger.snapshot();
    assert.deepEqual(retained.voting, { ...voting, acknowledged: false });
    // Inject a pending slot after insertion, before the transaction's final
    // read. A sequence witnesses that the trigger ran even after rollback.
    await owner.query(`CREATE SEQUENCE sv_format2.injected;
      CREATE FUNCTION sv_format2.add_pending() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO sv_format2.slots(tenant,definition,code,position,payload,credential)
          SELECT tenant,definition,code,size,decode('01','hex'),decode('','hex')
          FROM sv_format2.frozen
          WHERE tenant=NEW.tenant AND definition=NEW.definition AND code=NEW.code;
        IF NOT FOUND THEN RAISE EXCEPTION 'missing-frozen-row'; END IF;
        PERFORM nextval('sv_format2.injected');
        RETURN NEW;
      END $$;
      CREATE TRIGGER inject AFTER INSERT ON sv_format2.journal
      FOR EACH ROW WHEN (NEW.stage='voting') EXECUTE FUNCTION sv_format2.add_pending()`);
    try {
      await assert.rejects(prepare(), mismatch);
    } finally {
      await owner.query("DROP TRIGGER inject ON sv_format2.journal");
    }
    assert.deepEqual((await owner.query("SELECT is_called FROM sv_format2.injected")).rows, [
      { is_called: true },
    ]);
    assert.deepEqual((await pool.query("SELECT position FROM sv_format2.slots")).rows, []);
    assert.deepEqual(await rows(), [freeze]);
    assert.deepEqual(ledger.snapshot(), retained);
    assert.deepEqual(await prepare(), next);
    const saved = ledger.snapshot();
    assert.deepEqual(saved.voting, { ...voting, acknowledged: true });
    assert.deepEqual(await prepare(), next);
    assert.deepEqual(ledger.snapshot(), saved);
    assert.deepEqual(await rows(), [freeze, { stage: "voting", ...voting }]);
    const ops = { voting: unexpected, canvass: unexpected, count: unexpected, witness: unexpected };
    await assert.rejects(store.finalize(head, ops, unexpected), disabled);
    await owner.query("DELETE FROM sv_format2.journal WHERE stage='voting'");
    await assert.rejects(prepare(), mismatch);
    assert.deepEqual(await rows(), [freeze]);
    assert.deepEqual(ledger.snapshot(), saved);
    // Restore the exact durable row before testing the writer fence alone.
    await owner.query(
      `INSERT INTO sv_format2.journal(tenant,definition,code,stage,request,response)
       VALUES($1,$2,$3,'voting',$4,$5)`,
      [writer, pins.definition, pins.election, voting.request, voting.response],
    );
    assert.deepEqual(await prepare(), next);
    authority.change(authority.snapshot(), { kind: "fence" });
    await assert.rejects(prepare(), mismatch);
    assert.equal(signatures, 1);
  } finally {
    await close();
  }
}

// Both sessions use the same login and durable files. Keep the first
// signing callback outstanding until its peer has committed and acknowledged
// a different valid signature. No timing assumptions or simulated journal.
async function race() {
  const slow = await session(true, raceWriter);
  try {
    await slow.bindClose(head, slow.ledger);
    const fast = await session(false, raceWriter);
    try {
      const identity = "SELECT pg_backend_pid() AS pid, session_user AS login";
      const a = (await slow.pool.query<{ pid: number; login: string }>(identity)).rows[0];
      const b = (await fast.pool.query<{ pid: number; login: string }>(identity)).rows[0];
      assert(a && b && a.login === raceWriter && b.login === raceWriter && a.pid !== b.pid);
      assert.equal(slow.ledger.id, fast.ledger.id);
      let calls = 0;
      let winner: SignedRow | undefined;
      let committed: Buffer | undefined;
      const late = await slow.prepareCanvass(head, slow.ledger, "external", async (message) => {
        assert.equal(++calls, 1);
        assert.deepEqual(message, statement);
        const delayed = await operators.voting(message);
        assert.deepEqual(await fast.rows(), [freeze]);
        committed = await fast.prepareCanvass(head, fast.ledger, "external", async (other) => {
          assert.equal(++calls, 2);
          assert.deepEqual(other, statement);
          winner = await operators.voting(other);
          return winner;
        });
        assert(winner);
        assert.deepEqual(committed, await prepareCanvassClose(pins, history, winner));
        assert.notDeepEqual(committed, await prepareCanvassClose(pins, history, delayed));
        const voting = votingPair(winner);
        assert.deepEqual(await slow.rows(), [freeze, { stage: "voting", ...voting }]);
        assert.deepEqual(slow.ledger.snapshot().voting, { ...voting, acknowledged: true });
        return delayed;
      });
      assert(winner && committed);
      assert.deepEqual(late, committed);
      const voting = votingPair(winner);
      for (const peer of [slow, fast]) {
        assert.deepEqual(
          await peer.prepareCanvass(head, peer.ledger, "external", unexpected),
          committed,
        );
        assert.deepEqual(await peer.rows(), [freeze, { stage: "voting", ...voting }]);
        assert.deepEqual(peer.ledger.snapshot().voting, { ...voting, acknowledged: true });
      }
      assert.equal(calls, 2);
    } finally {
      await fast.close();
    }
  } finally {
    await slow.close();
  }
}

async function setClock() {
  await owner.query(`CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT 225::bigint $$`);
}

try {
  await install(owner, writer, raceWriter);
  await setClock();
  const binding = await bind();
  await rollback();
  // Only the disposable owner reinstates the original bound fixture.
  await owner.query("UPDATE sv_format2.frozen SET close_id=$1,history_digest=$2", [
    binding.id,
    binding.historyDigest,
  ]);
  await recover(await interrupt());
  await setClock();
  await race();
  console.log(
    "PostgreSQL guarded voting close recovered after commit failure without re-signing. Two live writers converged on one signed winner.",
  );
} finally {
  await owner.end();
}
