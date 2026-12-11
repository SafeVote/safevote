// Disposable rehearsal. A guarded store loses its primary after reserving
// a slot. The matching backup must stay paused without reconstructing it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { openPrefix, readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import { verifyHead } from "../../remote/format2/recording.ts";
import { compareRecovery } from "../../remote/format2/recovery-snapshot.ts";
import {
  checkCustody,
  guardRelease,
  guardSigning,
  sameCustody,
  type CustodyState,
  type Reservation,
} from "../../remote/format2/reservation-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { readPrimary } from "./recovery-snapshot.ts";
import { connect, install, socket, unexpected } from "./transfer-fixture.ts";

const tenant = "sv_custody";
const admin = connect("sv_owner");
function connectDatabase(database: string, user = tenant) {
  // Detach after every operation so TEMPLATE and DROP need no forced disconnect.
  return new Pool({ host: socket, port: 5432, database, ssl: false, user, maxUses: 1 });
}
const owner = connectDatabase("sv_current", "sv_owner");
const current = connectDatabase("sv_current");
const backup = connectDatabase("sv_backup");
const retainedPath = join(socket, "retained.sqlite");
const custodyPath = join(socket, "custody.sqlite");

try {
  await admin.query("CREATE DATABASE sv_current");
  await install(owner, tenant);
  await owner.query(`
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
    SET search_path=pg_catalog,pg_temp AS $$ SELECT 150::bigint $$;
  `);
  const { pins, history, reissue, replacement } = await scheduledElection();
  const { credential } = replacement;
  const retained = await openPrefix(retainedPath, pins, history);
  const head = await verifyHead(pins, history);
  const { size } = head;
  const reservation: Reservation = { position: size, payload: reissue, credential };
  const writer = tenant;
  const custody = openSqliteCustody(custodyPath, pins, { writer, head });
  const store = withRetention(
    await open(current, pins, history, { writer, authority: custody }),
    pins,
    retained,
  );
  try {
    const initial = custody.snapshot();
    checkCustody(initial, pins, writer, head, null);
    // A stale proposal gives the backup exactly the same retained
    // second as the reservation that will be missing after restore.
    await assert.rejects(
      store.reissue({ ...head, size: size + 1 }, reissue, credential, unexpected),
      /stale-head/,
    );
    await admin.query("CREATE DATABASE sv_backup TEMPLATE sv_current");
    await assert.rejects(
      store.reissue(head, reissue, credential, async () => {
        const { rows } = await current.query(
          `SELECT position, payload=$3 AND credential=$4 AS exact, note IS NULL AS pending
           FROM sv_format2.slots WHERE tenant=session_user AND definition=$1 AND code=$2`,
          [pins.definition, pins.election, reissue, credential],
        );
        assert.deepEqual(rows, [{ position: head.size, exact: true, pending: true }]);
        guardSigning(custody.snapshot(), pins, writer, head, reservation);
        throw Error("witness-offline");
      }),
      /witness-offline/,
    );
  } finally {
    custody.close();
    store.close();
    retained.close();
  }

  const opening = join(socket, "approved.sva");
  writeFileSync(opening, history, { flag: "wx", mode: 0o600 });
  function compare(database: string, primary: "exact" | "missing" | "different", fenced: boolean) {
    const result = spawnSync(
      process.execPath,
      [
        "deploy/postgres/compare-poll.ts",
        pins.definition,
        pins.election,
        opening,
        retainedPath,
        "--reservation",
        custodyPath,
      ],
      {
        env: {
          ...process.env,
          SV_POLL_USER: tenant,
          SV_POLL_DATABASE: database,
          SV_POLL_SOCKET: socket,
        },
        encoding: "utf8",
        timeout: 30000,
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert(
      result.stdout ===
        JSON.stringify({
          history: "identical",
          clock: "equal",
          freeze: "equal",
          pending: primary !== "missing",
          stages: [],
          authority: "unknown",
          reservation: { primary, checkpoint: "none", winner: false, fenced },
        }) +
          "\n",
      "unexpected stopped reservation report",
    );
  }
  compare("sv_current", "exact", false);
  // A copied slot at the right position with the original payload and a
  // different credential has the same public head and reservation bit.
  await admin.query("CREATE DATABASE sv_changed TEMPLATE sv_current");
  const changed = connectDatabase("sv_changed", "sv_owner");
  try {
    const result = await changed.query(
      "UPDATE sv_format2.slots SET credential=set_byte(credential,0,get_byte(credential,0) # 1)",
    );
    assert.equal(result.rowCount, 1);
  } finally {
    await changed.end();
  }
  compare("sv_changed", "different", false);
  const kept = await readRetainedSnapshot(retainedPath, pins);
  const original = await readPrimary(current, pins, history);
  assert.deepEqual(original, { ...kept, high: 150, frozen: false, pending: true, stages: [] });
  await admin.query("DROP DATABASE sv_current");
  await assert.rejects(readPrimary(current, pins, history), { code: "3D000" });

  const candidate = await readPrimary(backup, pins, history);
  assert.deepEqual(candidate, { ...original, pending: false });
  assert.deepEqual(await compareRecovery(pins, candidate, kept), {
    history: "identical",
    clock: "equal",
    freeze: "equal",
    pending: false,
    stages: [],
    authority: "unknown",
  });

  // After reopening and fencing, the gate must refuse the old writer
  // even for the original packet. No real signer is invoked here.
  const authority = openSqliteCustody(custodyPath, pins);
  let fenced: CustodyState;
  const restoredHead = { size: candidate.size, root: candidate.root };
  try {
    const saved = authority.snapshot();
    await assert.rejects(open(backup, pins, undefined, { writer, authority }), /custody-mismatch/);
    await assert.rejects(open(backup, pins), /custody-mismatch/);
    assert(sameCustody(authority.snapshot(), saved));
    checkCustody(saved, pins, writer, restoredHead, reservation);
    assert.throws(() => checkCustody(saved, pins, writer, restoredHead, null), /custody-mismatch/);
    assert.throws(() => guardRelease(saved, pins, writer, restoredHead), /custody-mismatch/);
    fenced = authority.change(saved, { kind: "fence" });
    assert.throws(() => guardSigning(fenced, pins, writer, head, reservation), /custody-mismatch/);
  } finally {
    authority.close();
  }

  compare("sv_backup", "missing", true);
  // This backup was shown to contain no pending slot. Never fill the gap
  // from a local request, recreate the authority or advance to a new writer.
  function attemptPromotion() {
    const gate = openSqliteCustody(custodyPath, pins);
    try {
      gate.change(gate.snapshot(), {
        kind: "promote",
        writer: "sv_backup",
        head: restoredHead,
        pending: null,
      });
    } finally {
      gate.close();
    }
  }
  assert.throws(attemptPromotion, /custody-mismatch/);
  const offline = join(socket, "offline.sqlite");
  renameSync(custodyPath, offline);
  assert.throws(attemptPromotion, { code: "ENOENT" });
  assert.equal(existsSync(custodyPath), false);
  renameSync(offline, custodyPath);
  assert.throws(attemptPromotion, /custody-mismatch/);
  const final = openSqliteCustody(custodyPath, pins);
  try {
    const state = final.snapshot();
    assert(sameCustody(state, fenced));
    assert.equal(state.fenced, true);
    assert.equal(state.writer, writer);
    assert(state.pending);
    assert.equal(state.pending.position, size);
    assert(state.pending.payload.equals(reissue));
    assert(state.pending.credential.equals(credential));
  } finally {
    final.close();
  }
  assert.deepEqual(await readPrimary(backup, pins, history), candidate);
  assert.deepEqual(await readRetainedSnapshot(retainedPath, pins), kept);
  console.log(
    "PostgreSQL: missing reservation or unavailable custody kept a matching backup paused.",
  );
} finally {
  await Promise.all([admin.end(), owner.end(), current.end(), backup.end()]);
}
