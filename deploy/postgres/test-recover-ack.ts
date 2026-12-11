// A scheduled reissue committed to PostgreSQL. Recovery may acknowledge
// exactly that signed result, without sampling time or issuing another note.
import assert from "node:assert/strict";
import { join } from "node:path";
import type { CustodyBinding } from "../../remote/format2/custody-dispatch.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { checkReissue, proposeReissue, verifyHead } from "../../remote/format2/recording.ts";
import { advanceCustody, checkCustody } from "../../remote/format2/reservation-custody.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import {
  grantFormat2,
  openPostgresRecordingStore as open,
  recoverPostgresAcknowledgment as recover,
} from "./format2.ts";
import { connect, install, socket, unexpected } from "./transfer-fixture.ts";

const writer = "sv_recover";
const owner = connect("sv_owner");
const pool = connect(writer);
const other = connect("sv_other");
const journal = join(socket, "reservation.sqlite");
const retained = join(socket, "prefix.sqlite");
const mismatch = /custody-mismatch/;

async function exercise() {
  const { pins, history, reissue, replacement, operators } = await scheduledElection();
  const key = replacement.credential;
  const head = await verifyHead(pins, history);
  const reservation = { position: head.size, payload: reissue, credential: key };
  const first = openSqliteCustody(journal, pins, { writer, head });
  const prefix = await openPrefix(retained, pins, history);
  const interrupted: CustodyBinding = {
    writer,
    authority: {
      ...first,
      change(prior, action) {
        if (action.kind === "acknowledge") throw Error("lost-ack");
        return first.change(prior, action);
      },
    },
  };
  const store = withRetention(await open(pool, pins, history, interrupted), pins, prefix);
  const proposal = await proposeReissue(pins, history, reissue, key);
  const note = Buffer.from(await operators.witness(proposal.checkpoint));
  const winner = await checkReissue(pins, history, reissue, key, note);
  try {
    await assert.rejects(
      store.reissue(head, reissue, key, async (checkpoint) => {
        assert.deepEqual(checkpoint, proposal.checkpoint);
        return note;
      }),
      /lost-ack/,
    );
    await assert.rejects(store.reissue(head, reissue, key, unexpected), mismatch);
  } finally {
    store.close();
    first.close();
    prefix.close();
  }

  const authority = openSqliteCustody(journal, pins);
  let kept = await openPrefix(retained, pins);
  const binding = { writer, authority };
  const prior = authority.snapshot();
  const resume = () => recover(pool, pins, binding, kept, prior);
  const tip = { size: head.size + 1, root: winner.root };
  async function primary() {
    assert.deepEqual((await pool.query("SELECT custody,high FROM sv_format2.election")).rows, [
      { custody: authority.id, high: "150" },
    ]);
    assert.deepEqual(
      (await pool.query("SELECT size,root,history FROM sv_format2.history ORDER BY size")).rows,
      [
        { ...head, history },
        { ...tip, history: winner.history },
      ],
    );
    assert.deepEqual(
      (await pool.query("SELECT position,payload,credential,note FROM sv_format2.slots")).rows,
      [{ ...reservation, note }],
    );
  }
  try {
    checkCustody(prior, pins, writer, head, reservation);
    await primary();
    await assert.rejects(open(pool, pins, undefined, binding), mismatch);
    // Recovery cannot re-observe the voting window or admit a new request.
    await owner.query(`CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE plpgsql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ BEGIN RAISE EXCEPTION 'unexpected-clock'; END $$`);
    await assert.rejects(recover(other, pins, binding, kept, prior), mismatch);
    await assert.rejects(
      recover(pool, pins, { ...binding, writer: "sv_other" }, kept, prior),
      mismatch,
    );
    await owner.query("UPDATE sv_format2.election SET custody='ordinary'");
    await assert.rejects(resume(), mismatch);
    await owner.query("UPDATE sv_format2.election SET custody=$1", [authority.id]);
    await owner.query(
      "GRANT EXECUTE ON FUNCTION sv_format2.freeze(text,text,integer,text) TO sv_recover",
    );
    await assert.rejects(resume(), /invalid-poll-login/);
    await owner.query(
      "REVOKE EXECUTE ON FUNCTION sv_format2.freeze(text,text,integer,text) FROM sv_recover",
    );
    await owner.query("UPDATE sv_format2.election SET closes=201");
    await assert.rejects(resume(), /damaged-history/);
    await owner.query("UPDATE sv_format2.election SET closes=200");
    const noClock = { ...kept };
    delete noClock.retainClock;
    await assert.rejects(recover(pool, pins, binding, noClock, prior), /stale-prefix/);
    for (const high of [149, 151]) {
      await owner.query("UPDATE sv_format2.election SET high=$1", [high]);
      await assert.rejects(resume(), /stale-prefix/);
    }
    await owner.query("UPDATE sv_format2.election SET high=150");
    assert(typeof kept.retainClock === "function");
    await kept.retainClock(150, 150);

    await owner.query(`INSERT INTO sv_format2.frozen(tenant,definition,code,size,root)
      SELECT tenant,definition,code,size,root FROM sv_format2.history ORDER BY size DESC LIMIT 1`);
    await assert.rejects(resume(), mismatch);
    await owner.query("DELETE FROM sv_format2.frozen");
    await owner.query("UPDATE sv_format2.slots SET credential=$1", [Buffer.from([0])]);
    await assert.rejects(resume(), mismatch);
    await owner.query("UPDATE sv_format2.slots SET credential=$1", [key]);

    // A genuine second signature on the very same tree cannot replace
    // the winner, even when the primary's slot and history agree.
    const otherNote = Buffer.from(await operators.witness(proposal.checkpoint));
    const alternate = await checkReissue(pins, history, reissue, key, otherNote);
    assert.equal(alternate.root, tip.root);
    assert(!alternate.history.equals(winner.history));
    await owner.query("UPDATE sv_format2.slots SET note=$1", [otherNote]);
    await assert.rejects(resume(), mismatch);
    async function setResult(bytes: Buffer, signed: Buffer) {
      await owner.query("UPDATE sv_format2.slots SET note=$1", [signed]);
      await owner.query("UPDATE sv_format2.history SET history=$1 WHERE size=$2", [
        bytes,
        tip.size,
      ]);
    }
    await setResult(alternate.history, otherNote);
    await assert.rejects(resume(), mismatch);
    assert.deepEqual(await kept.read(), { ...head, history });
    assert.deepEqual(authority.snapshot(), prior);
    await setResult(winner.history, note);
    const different = await openPrefix(join(socket, "different.sqlite"), pins, history);
    try {
      assert(typeof different.retainClock === "function");
      await different.retainClock(0, 150);
      await different.retain(alternate.history);
      await assert.rejects(recover(pool, pins, binding, different, prior), /stale-prefix/);
      assert.deepEqual(await different.read(), { ...tip, history: alternate.history });
      assert.deepEqual(authority.snapshot(), prior);
    } finally {
      different.close();
    }

    // Lose the independent prefix reply. Restart against the exact already
    // retained winner, then repeat with the original explicit predecessor.
    await assert.rejects(
      recover(
        pool,
        pins,
        binding,
        {
          ...kept,
          async retain(bytes) {
            await kept.retain(bytes);
            throw Error("lost-prefix-reply");
          },
        },
        prior,
      ),
      /lost-prefix-reply/,
    );
    kept.close();
    kept = await openPrefix(retained, pins);
    assert(typeof kept.retainClock === "function");
    assert.deepEqual(await kept.read(), { ...tip, history: winner.history });
    assert.deepEqual(authority.snapshot(), prior);
    await assert.rejects(open(pool, pins, undefined, binding), mismatch);
    await resume();
    const acknowledged = advanceCustody(prior, { kind: "acknowledge", reservation, head: tip });
    assert.deepEqual(authority.snapshot(), acknowledged);
    await resume();
    assert.deepEqual(authority.snapshot(), acknowledged);
    // On a lost ACK reply even substituting the same valid result in
    // *both* databases must still disagree with the independent winner.
    const substitute = await openPrefix(join(socket, "different.sqlite"), pins);
    try {
      await setResult(alternate.history, otherNote);
      await assert.rejects(recover(pool, pins, binding, substitute, prior), mismatch);
      assert.deepEqual(await substitute.read(), { ...tip, history: alternate.history });
      assert.deepEqual(authority.snapshot(), acknowledged);
      await setResult(winner.history, note);
    } finally {
      substitute.close();
    }
    const recovered = withRetention(await open(pool, pins, undefined, binding), pins, kept);
    try {
      assert.deepEqual(await recovered.reissue(head, reissue, key, unexpected), winner);
    } finally {
      recovered.close();
    }
    await primary();
    await kept.retainClock(150, 150);
  } finally {
    authority.close();
    kept.close();
  }
}

try {
  await install(owner);
  await owner.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    CREATE ROLE sv_recover LOGIN; CREATE ROLE sv_other LOGIN;
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT 150::bigint $$`);
  await grantFormat2(owner, writer, "guarded");
  await grantFormat2(owner, "sv_other", "guarded");
  await exercise();
  console.log(
    "PostgreSQL recovered one scheduled acknowledgment with the original signed bytes and clock.",
  );
} finally {
  await Promise.all([owner.end(), pool.end(), other.end()]);
}
