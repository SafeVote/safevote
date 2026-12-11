// Disposable scheduled poll. A second journal deliberately matches every
// reservation and signed head. Only its independent identity differs.
import assert from "node:assert/strict";
import { join } from "node:path";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { verifyHead, type Reissued } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const writer = "sv_restart";
const owner = connect("sv_owner");
const pool = connect(writer);
const other = connect("sv_other");
const path = join(socket, "journal.sqlite");
const retained = join(socket, "prefix.sqlite");
const { pins, history, reissue, replacement, operators } = await scheduledElection();
const key = replacement.credential;
const head = await verifyHead(pins, history);
const reservation = { position: head.size, payload: reissue, credential: key };
const mismatch = /custody-mismatch/;
const unsupported = /custody-unsupported/;
let calls = 0;
function unexpected(): never {
  calls++;
  throw Error("unexpected-signer");
}

async function primary() {
  const rows = [];
  for (const table of ["election", "history", "slots", "frozen", "journal"])
    rows.push((await pool.query(`SELECT * FROM sv_format2.${table} t ORDER BY to_jsonb(t)`)).rows);
  return rows;
}

async function checkRefusals(store: RecordingStore, id: string, substitute: string) {
  // Change the marker after opening. The very next transaction must
  // refuse, even for a retry that already has a witnessed receipt.
  for (const marker of ["ordinary", substitute]) {
    await owner.query("UPDATE sv_format2.election SET custody=$1", [marker]);
    await assert.rejects(store.head(), mismatch);
    await assert.rejects(store.resume(unexpected), mismatch);
    await assert.rejects(store.recoverPoll(history, reissue, key, unexpected), mismatch);
    await assert.rejects(store.reissue(head, reissue, key, unexpected), mismatch);
  }
  await owner.query("UPDATE sv_format2.election SET custody=$1", [id]);
  const tip = await store.head();
  await assert.rejects(
    store.finalize(
      tip,
      {
        voting: unexpected,
        canvass: unexpected,
        count: unexpected,
        witness: unexpected,
      },
      unexpected,
    ),
    unsupported,
  );
  const args = [pins.definition, pins.election];
  await assert.rejects(
    pool.query("SELECT sv_format2.freeze($1,$2,$3,$4)", [...args, tip.size, tip.root]),
    unsupported,
  );
  await assert.rejects(
    pool.query("SELECT sv_format2.save($1,$2,'voting',$3,$4)", [
      ...args,
      Buffer.of(1),
      Buffer.of(2),
    ]),
    unsupported,
  );
  assert.equal(calls, 0);
}

async function exercise() {
  const seed = { writer, head };
  const twin = openSqliteCustody(join(socket, "other.sqlite"), pins, seed);
  const first = openSqliteCustody(path, pins, seed);
  const id = first.id;
  try {
    assert.notEqual(id, twin.id);
    const wrong = openSqliteCustody(join(socket, "wrong.sqlite"), pins, {
      writer,
      head: { ...head, size: head.size + 1 },
    });
    try {
      await assert.rejects(open(pool, pins, history, { writer, authority: wrong }), mismatch);
      assert.equal((await pool.query("SELECT FROM sv_format2.election")).rowCount, 0);
    } finally {
      wrong.close();
    }
    (await open(pool, pins, history, { writer, authority: first })).close();
    (await openPrefix(retained, pins, history)).close();
  } finally {
    first.close();
  }

  let receipt: Reissued | undefined;
  try {
    for (const stage of ["empty", "pending", "acknowledged"]) {
      const authority = openSqliteCustody(path, pins);
      const prefix = await openPrefix(retained, pins);
      const binding = { writer, authority };
      try {
        assert.equal(authority.id, id);
        const saved = authority.snapshot();
        assert.deepEqual(twin.snapshot(), saved);
        const high = stage === "empty" ? 0 : 150;
        assert.deepEqual((await pool.query("SELECT custody,high FROM sv_format2.election")).rows, [
          { custody: id, high: String(high) },
        ]);
        const before = await primary();
        const kept = await prefix.state();
        await assert.rejects(open(pool, pins), mismatch);
        await assert.rejects(open(pool, pins, undefined, { writer, authority: twin }), mismatch);
        await assert.rejects(open(other, pins, undefined, binding), mismatch);
        await assert.rejects(
          open(pool, pins, undefined, { writer, authority: { ...authority, id: "ordinary" } }),
          /invalid-custody/,
        );
        const raw = await open(pool, pins, undefined, binding);
        await assert.rejects(raw.resume(unexpected), unsupported);
        await assert.rejects(raw.freeze(saved.head), unsupported);
        const store = withRetention(raw, pins, prefix);
        try {
          await checkRefusals(store, id, twin.id);
          assert.deepEqual(await primary(), before);
          assert.deepEqual(await prefix.state(), kept);
          assert(typeof prefix.retainClock === "function");
          await prefix.retainClock(high, high);
          assert.deepEqual(authority.snapshot(), saved);
          assert.deepEqual(twin.snapshot(), saved);

          if (stage === "empty") {
            await assert.rejects(
              store.reissue(head, reissue, key, async () => {
                throw Error("witness-offline");
              }),
              /witness-offline/,
            );
            twin.change(saved, { kind: "reserve", reservation });
          } else if (stage === "pending") {
            const recovered = await store.recoverPoll(history, reissue, key, async (note) =>
              operators.witness(note),
            );
            assert(recovered.replacement);
            receipt = recovered.replacement.result;
            const { winner } = authority.snapshot();
            assert(winner);
            const chosen = twin.change(saved, { kind: "retain", reservation, winner });
            twin.change(chosen, { kind: "acknowledge", reservation, head: recovered.head });
          } else {
            assert(receipt);
            assert.deepEqual(await store.reissue(head, reissue, key, unexpected), receipt);
            assert.equal(calls, 0);
            assert.deepEqual(authority.snapshot(), saved);
            // A pre-binding schema is not evidence of an ordinary election.
            await owner.query("ALTER TABLE sv_format2.election DROP COLUMN custody");
            await assert.rejects(open(pool, pins), mismatch);
            await assert.rejects(open(pool, pins, undefined, binding), mismatch);
            await assert.rejects(store.head(), mismatch);
            assert.deepEqual(authority.snapshot(), saved);
          }
        } finally {
          store.close();
        }
      } finally {
        prefix.close();
        authority.close();
      }
    }
  } finally {
    twin.close();
  }
}

try {
  await install(owner, writer, "sv_other");
  await owner.query(`CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
    SET search_path=pg_catalog,pg_temp AS $$ SELECT 150::bigint $$`);
  await exercise();
  console.log(
    "PostgreSQL kept the original custody binding across empty, pending and acknowledged restarts.",
  );
} finally {
  await Promise.all([owner.end(), pool.end(), other.end()]);
}
