// Disposable cluster. The database owner controls the two successive SQL
// samples. The private case supervisor has its own independent clock.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { join } from "node:path";
import { openPrefix, readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import { proposeReissue, verifyHead } from "../../remote/format2/recording.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import {
  readDisplacementUse,
  rehearseDisplacement,
  reviewedCase,
  type ReplacementCase,
} from "../../scripts/rehearse-displacement.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const { pins, history, reissue, replacement } = await scheduledElection();
const head = await verifyHead(pins, history);
const pending = { position: head.size, payload: reissue, credential: replacement.credential };
const { handle, oldCredential, newCredential } = await proposeReissue(
  pins,
  history,
  reissue,
  replacement.credential,
);
const owner = connect("sv_owner");
const denied = { message: "approval-mismatch" };
const writers = ["sv_expiry", "sv_cutoff", "sv_abort", "sv_pending"] as const;
async function trial(writer: (typeof writers)[number]) {
  const primary = connect(writer);
  const prefix = join(socket, writer + ".prefix");
  const reservation = join(socket, writer + ".custody");
  const paths = { primary, prefix, reservation };
  const authority = openSqliteCustody(reservation, pins, { writer, head });
  try {
    (await openPrefix(prefix, pins, history)).close();
    (await openPostgresRecordingStore(primary, pins, history, { writer, authority })).close();
    const c: ReplacementCase = {
      pins,
      head,
      writer,
      handle,
      oldCredential,
      newCredential,
      pending,
      caseId: hash("sha256", writer),
      reservationId: authority.id,
      expires: writer === "sv_expiry" ? 160 : 200,
      revision: 1,
      // As in the SQLite timing test, the review is an external input.
      sources: [history, history],
    };
    const digest = reviewedCase(c);
    const approve = { finding: "displaced", registrar: digest, reviewer: digest };
    await rehearseDisplacement(paths, c, { approve }, () => 100);
    async function reserve(first: number, supervisor: number) {
      await owner.query("SELECT setval('sv_format2.test_clock',$1,false)", [first]);
      await rehearseDisplacement(paths, c, "reserve", () => supervisor);
    }
    async function check(
      high: number,
      retained: number,
      outcome: "unused" | "interrupted" | "pending",
    ) {
      assert.deepEqual((await primary.query("SELECT high FROM sv_format2.election")).rows, [
        { high: String(high) },
      ]);
      assert.equal((await readRetainedSnapshot(prefix, pins, history)).high, retained);
      const { rows } = await primary.query(
        "SELECT position,payload,credential,note FROM sv_format2.slots",
      );
      assert.deepEqual(rows, outcome === "pending" ? [{ ...pending, note: null }] : []);
      const state = authority.snapshot();
      assert.deepEqual(state.pending, outcome === "unused" ? null : pending);
      assert.equal(state.signer, null);
      assert.equal(state.winner, null);
      if (outcome === "unused") assert.throws(() => readDisplacementUse(reservation, c), denied);
      else
        assert.deepEqual(readDisplacementUse(reservation, c), {
          approvalDigest: digest,
          used: true,
          successor: null,
        });
    }
    if (writer === "sv_expiry") {
      await assert.rejects(reserve(158, 160), denied);
      await assert.rejects(reserve(158, 159), denied);
      await check(158, 158, "unused");
    } else if (writer === "sv_cutoff") {
      // Dispatch at 199, then the locked INSERT observes closing at 200.
      await assert.rejects(reserve(199, 199), /outside-window/);
      await assert.rejects(reserve(198, 199), /outside-window/);
      await check(200, 200, "unused");
      await owner.query("UPDATE sv_format2.election SET high=198 WHERE tenant=$1", [writer]);
      await assert.rejects(reserve(198, 199), /stale-prefix/);
      await check(198, 200, "unused");
    } else if (writer === "sv_abort") {
      // The deferred trigger aborts COMMIT after the independent spend and
      // after retention of the database's second clock observation.
      await owner.query(`
        CREATE FUNCTION sv_format2.interrupt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'interrupted-reserve'; END $$;
        CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON sv_format2.slots
          DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sv_format2.interrupt()`);
      try {
        await assert.rejects(reserve(198, 199), /interrupted-reserve/);
      } finally {
        await owner.query(
          "DROP TRIGGER interrupt ON sv_format2.slots; DROP FUNCTION sv_format2.interrupt()",
        );
      }
      await assert.rejects(reserve(198, 199), /custody-mismatch/);
      await check(198, 199, "interrupted");
    } else {
      // The decision sample matches the committed floor, but predates the
      // current locked SQL reservation. The first attempt must roll back.
      await assert.rejects(reserve(198, 198), denied);
      await check(198, 198, "unused");
      await reserve(198, 199);
      await assert.rejects(reserve(198, 199), /custody-mismatch/);
      await check(199, 199, "pending");
    }
  } finally {
    authority.close();
    await primary.end();
  }
}

try {
  await install(owner, ...writers);
  await owner.query(`
    CREATE SEQUENCE sv_format2.test_clock;
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT nextval('sv_format2.test_clock') $$;
  `);
  for (const writer of writers) await trial(writer);
  console.log(
    "PostgreSQL checked scheduled displacement, expiry, rollback and interrupted commit.",
  );
} finally {
  await owner.end();
}
