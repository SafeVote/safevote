// Disposable PostgreSQL primary and independently reopened SQLite custody.
// Exercise the opt-in coordinator, including the gaps between durable writes.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { verifyHead } from "../../remote/format2/recording.ts";
import {
  checkCustody,
  guardRelease,
  guardSigning,
} from "../../remote/format2/reservation-custody.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import {
  ballotNote,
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
  unexpected,
} from "./transfer-fixture.ts";

const initial = { ...(await verifyHead(pins, before)), history: before };
const owner = connect("sv_owner");
const mismatch = /custody-mismatch/;

async function exercise(mode: "interrupted" | "fenced" | "unacknowledged") {
  const writer = "sv_" + mode;
  const pool = connect(writer);
  const path = join(socket, writer + ".sqlite");
  const prefix = await openPrefix(join(socket, writer + "-prefix.sqlite"), pins, before);
  const authority = openSqliteCustody(path, pins, { writer, head: initial });
  const observer = openSqliteCustody(path, pins);
  const raw = await open(pool, pins, before, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  const reservation = { position: initial.size, payload: body, credential: key };
  async function stopped() {
    const prior = observer.snapshot();
    await assert.rejects(open(pool, pins), mismatch);
    await assert.rejects(open(pool, pins, undefined, { writer, authority: observer }), mismatch);
    assert.deepEqual(observer.snapshot(), prior);
  }
  try {
    await assert.rejects(raw.freeze(initial), /custody-unsupported/);
    if (mode === "interrupted") {
      // Force COMMIT to fail, after the insert returned successfully. A
      // rolled-back primary cannot erase the already durable authority intent.
      await owner.query(`
        CREATE FUNCTION sv_format2.interrupt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'interrupted-reserve'; END $$;
        CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON sv_format2.slots
          DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sv_format2.interrupt()`);
      try {
        await assert.rejects(store.reissue(initial, body, key, unexpected), /interrupted-reserve/);
      } finally {
        await owner.query(
          "DROP TRIGGER interrupt ON sv_format2.slots; DROP FUNCTION sv_format2.interrupt()",
        );
      }
      assert.equal((await pool.query("SELECT FROM sv_format2.slots")).rowCount, 0);
      checkCustody(observer.snapshot(), pins, writer, initial, reservation);
      await assert.rejects(store.reissue(initial, body, key, unexpected), mismatch);
      assert.equal((await pool.query("SELECT FROM sv_format2.slots")).rowCount, 0);
      await stopped();
      return;
    }

    // Check both durable copies at witness dispatch, before returning a note.
    async function witness(text: Buffer) {
      guardSigning(observer.snapshot(), pins, writer, initial, reservation);
      const { rows } = await pool.query(
        `SELECT position, payload=$1 AND credential=$2 AS exact, note IS NULL AS pending
         FROM sv_format2.slots`,
        [body, key],
      );
      assert.deepEqual(rows, [{ position: initial.size, exact: true, pending: true }]);
      return signed(reissueNote)(text);
    }

    if (mode === "unacknowledged") {
      const db = new DatabaseSync(path);
      try {
        db.exec(`CREATE TRIGGER interrupt AFTER UPDATE ON custody
          WHEN OLD.position IS NOT NULL AND NEW.position IS NULL
          BEGIN SELECT RAISE(ABORT,'interrupted-ack'); END`);
        await assert.rejects(store.reissue(initial, body, key, witness), /interrupted-ack/);
        db.exec("DROP TRIGGER interrupt");
      } finally {
        db.close();
      }
      const committed = await pool.query(
        `SELECT size, history=$1 AS exact FROM sv_format2.history ORDER BY size DESC LIMIT 1`,
        [evidence],
      );
      assert.deepEqual(committed.rows, [{ size: initial.size + 1, exact: true }]);
      checkCustody(observer.snapshot(), pins, writer, initial, reservation);
      await assert.rejects(store.reissue(initial, body, key, unexpected), mismatch);
      assert.deepEqual(await prefix.read(), initial);
      await stopped();
      return;
    }

    const change = await store.reissue(initial, body, key, witness);
    assert(change.history.equals(evidence));
    const prior = await store.head();
    guardRelease(observer.snapshot(), pins, writer, prior);
    assert.deepEqual(await store.reissue(initial, body, key, unexpected), change);

    // Fence through a different connection while the valid ballot reply
    // is in flight. The writer must discard it and keep the exact slot.
    const ballot = { position: prior.size, payload: submission, credential: Buffer.alloc(0) };
    await assert.rejects(
      store.record(prior, submission, async (text) => {
        const state = observer.snapshot();
        guardSigning(state, pins, writer, prior, ballot);
        const note = await signed(ballotNote)(text);
        observer.change(state, { kind: "fence" });
        return note;
      }),
      mismatch,
    );
    assert(observer.snapshot().fenced);
    assert.deepEqual(await prefix.read(), prior);
    const result = await pool.query(
      `SELECT position, payload=$1 AND octet_length(credential)=0 AS exact
       FROM sv_format2.slots WHERE note IS NULL`,
      [submission],
    );
    assert.deepEqual(result.rows, [{ position: prior.size, exact: true }]);
    await assert.rejects(store.resume(unexpected), mismatch);
    await stopped();
    assert.equal((await pool.query("SELECT FROM sv_format2.history")).rowCount, 2);
  } finally {
    store.close();
    observer.close();
    authority.close();
    prefix.close();
    await pool.end();
  }
}

async function ordinary() {
  const login = "sv_ordinary";
  const pool = connect(login);
  // The journal and requested writer agree with each other, but that
  // writer is not the authenticated PostgreSQL login. Refuse before provision.
  const writer = "sv_fenced";
  const authority = openSqliteCustody(join(socket, "other.sqlite"), pins, {
    writer,
    head: initial,
  });
  try {
    await assert.rejects(open(pool, pins, before, { writer, authority }), mismatch);
    assert.equal((await pool.query("SELECT FROM sv_format2.election")).rowCount, 0);
  } finally {
    authority.close();
  }
  const store = await open(pool, pins, before);
  try {
    const head = await store.head();
    const extra = openSqliteCustody(join(socket, "extra.sqlite"), pins, {
      writer: login,
      head,
    });
    try {
      await assert.rejects(
        open(pool, pins, undefined, { writer: login, authority: extra }),
        mismatch,
      );
      // A handle opened in ordinary mode must also check the marker on
      // every lock. Simulate a different restored election row in place.
      await owner.query("UPDATE sv_format2.election SET custody=$1 WHERE tenant=$2", [
        extra.id,
        login,
      ]);
      await assert.rejects(store.reissue(head, body, key, unexpected), mismatch);
      await assert.rejects(store.freeze(head), mismatch);
      assert.equal((await pool.query("SELECT FROM sv_format2.slots")).rowCount, 0);
      assert.equal(extra.snapshot().serial, 0);
      await owner.query("UPDATE sv_format2.election SET custody='ordinary' WHERE tenant=$1", [
        login,
      ]);
    } finally {
      extra.close();
    }
    const change = await store.reissue(head, body, key, signed(reissueNote));
    assert(change.history.equals(evidence));
    assert.deepEqual(await store.reissue(head, body, key, unexpected), change);
  } finally {
    store.close();
    await pool.end();
  }
}

try {
  await install(owner, "sv_interrupted", "sv_fenced", "sv_unacknowledged", "sv_ordinary");
  await exercise("interrupted");
  await exercise("fenced");
  await exercise("unacknowledged");
  await ordinary();
  console.log(
    "PostgreSQL custody: interrupted reservations, fenced replies, acknowledgement and ordinary retries checked.",
  );
} finally {
  await owner.end();
}
