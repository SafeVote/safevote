// Disposable cluster only. A same-second reservation can disappear without
// changing the witnessed history, retained clock or freeze marker.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { openPrefix, readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import { compareRecovery } from "../../remote/format2/recovery-snapshot.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { readPrimary } from "./recovery-snapshot.ts";
import { before, connect, install, pins as manualPins, socket } from "./transfer-fixture.ts";

const tenant = "sv_review";
const admin = connect("sv_owner");
function database(name: string) {
  const common = { host: socket, port: 5432, database: name, ssl: false, maxUses: 1 };
  return {
    owner: new Pool({ ...common, user: "sv_owner" }),
    reader: new Pool({ ...common, user: tenant, options: "-c default_transaction_read_only=on" }),
  };
}
const current = database("sv_current");
const backup = database("sv_backup");
const writer = new Pool({
  host: socket,
  port: 5432,
  database: "sv_current",
  ssl: false,
  user: tenant,
  maxUses: 1,
});
const path = join(socket, "prefix.sqlite");

async function prepare() {
  await admin.query("CREATE DATABASE sv_current");
  await install(current.owner, tenant);
  await current.owner.query(`
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
    SET search_path=pg_catalog,pg_temp AS $$ SELECT 150::bigint $$;
  `);
  const { pins, history, reissue, replacement } = await scheduledElection();
  const prefix = await openPrefix(path, pins, history);
  const store = withRetention(await open(writer, pins, history), pins, prefix);
  try {
    const head = await store.head();
    await assert.rejects(store.freeze(head), /still-open/);
    // maxUses=1 releases every connection before the physical copy.
    await admin.query("CREATE DATABASE sv_backup TEMPLATE sv_current");
    // Stop after the actual reservation transaction, before any signer call.
    const reserved = await writer.query("SELECT allowed FROM sv_format2.reserve($1,$2,$3,$4,$5)", [
      pins.definition,
      pins.election,
      head.size,
      reissue,
      replacement.credential,
    ]);
    assert.deepEqual(reserved.rows, [{ allowed: true }]);
    return { pins, history, head };
  } finally {
    store.close();
    prefix.close();
  }
}

// A separate election exercises filtering and journal stage names. Its
// synthetic journal bytes have no signatures and cannot serve as a tally.
async function manualFixture() {
  const manual = await open(writer, manualPins, before);
  try {
    const head = await manual.head();
    await manual.freeze(head);
    for (const stage of ["freeze", "voting", "canvass"]) {
      await writer.query("SELECT sv_format2.save($1,$2,$3,$4,$5)", [
        manualPins.definition,
        manualPins.election,
        stage,
        Buffer.of(1),
        Buffer.of(2),
      ]);
    }
    return head;
  } finally {
    manual.close();
  }
}

try {
  const { pins, history, head } = await prepare();
  const manual = await manualFixture();
  const opening = join(socket, "opening.sva1");
  writeFileSync(opening, history, { flag: "wx", mode: 0o600 });
  function compare(dbName: string, user = tenant) {
    const run = spawnSync(
      process.execPath,
      ["deploy/postgres/compare-poll.ts", pins.definition, pins.election, opening, path],
      {
        env: {
          ...process.env,
          SV_POLL_SOCKET: socket,
          SV_POLL_DATABASE: dbName,
          SV_POLL_USER: user,
        },
        encoding: "utf8",
        timeout: 30000,
      },
    );
    if (run.error) throw run.error;
    return run;
  }
  // With normal writer grants the CLI must request a read-only session itself.
  const normal = compare("sv_current");
  assert.equal(normal.status, 0, normal.stderr);
  await admin.query("ALTER ROLE sv_review SET default_transaction_read_only=on");
  const expected = { ...head, frozen: false, high: 150 };
  const kept = await readRetainedSnapshot(path, pins);
  assert.deepEqual(kept, expected);
  for (const db of [current, backup]) {
    // Leave only SELECT under the original tenant's row policy. Even the
    // lock and clock functions are inaccessible during offline inspection.
    await db.owner.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_format2 FROM sv_review");
    const { rows } = await db.reader.query("SHOW transaction_read_only");
    assert.deepEqual(rows, [{ transaction_read_only: "on" }]);
    const pending = db === current;
    const primary = await readPrimary(db.reader, pins, history);
    assert.deepEqual(primary, { ...expected, pending, stages: [] });
    const report = await compareRecovery(pins, primary, kept);
    assert.deepEqual(report, {
      history: "identical",
      clock: "equal",
      freeze: "equal",
      pending,
      stages: [],
      authority: "unknown",
    });
    const run = compare(pending ? "sv_current" : "sv_backup");
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, JSON.stringify(report) + "\n");
    if (pending) assert.equal(normal.stdout, run.stdout);
    await assert.rejects(
      compareRecovery(pins, { ...primary, size: head.size + 1 }, kept),
      /damaged-history/,
    );
    await assert.rejects(readPrimary(db.reader, pins, history.subarray(1)), /wrong-opening/);
    // Reading twice must neither drain the reservation nor restore it.
    assert.deepEqual(await readPrimary(db.reader, pins, history), primary);
  }
  const privileged = compare("sv_current", "sv_owner");
  assert.equal(privileged.status, 1);
  assert.equal(privileged.stdout, "");
  // Even the original tenant with matching data must lose access if elevated.
  await admin.query("GRANT CREATE ON DATABASE sv_current TO sv_review");
  const elevated = compare("sv_current");
  assert.equal(elevated.status, 1);
  assert.equal(elevated.stdout, "");
  await admin.query("REVOKE CREATE ON DATABASE sv_current FROM sv_review");
  assert.deepEqual(await readRetainedSnapshot(path, pins), kept);
  assert.deepEqual(await readPrimary(current.reader, manualPins, before), {
    ...manual,
    high: null,
    frozen: true,
    pending: false,
    stages: ["freeze", "voting", "canvass"],
  });
  await assert.rejects(readPrimary(backup.reader, manualPins, before), /wrong-election/);

  // Only the fixture owner changes data. The reader must refuse an
  // impossible frozen reservation, a substituted schedule and a stage gap.
  // Make the deadline itself valid so only the pending slot forbids freeze.
  await current.owner.query("UPDATE sv_format2.election SET high=closes WHERE definition=$1", [
    pins.definition,
  ]);
  await current.owner.query(
    `INSERT INTO sv_format2.frozen(tenant,definition,code,size,root)
     SELECT tenant,definition,code,size,root FROM sv_format2.history WHERE definition=$1`,
    [pins.definition],
  );
  await assert.rejects(readPrimary(current.reader, pins, history), /damaged-history/);
  // A well-formed disagreement is a report, never a clearance or a repair.
  await backup.owner.query("UPDATE sv_format2.election SET high=149");
  const rollback = compare("sv_backup");
  assert.equal(rollback.status, 0, rollback.stderr);
  assert.equal(
    rollback.stdout,
    JSON.stringify({
      history: "identical",
      clock: "retained-ahead",
      freeze: "equal",
      pending: false,
      stages: [],
      authority: "unknown",
    }) + "\n",
  );
  assert.equal((await readPrimary(backup.reader, pins, history)).high, 149);
  await backup.owner.query("UPDATE sv_format2.election SET closes=201");
  await assert.rejects(readPrimary(backup.reader, pins, history), /damaged-history/);
  await current.owner.query("DELETE FROM sv_format2.journal WHERE stage='voting'");
  await assert.rejects(readPrimary(current.reader, manualPins, before), /journal-corrupt/);
  console.log(
    "PostgreSQL: offline snapshots expose a same-second pending slot without authorizing recovery",
  );
} finally {
  await Promise.all([
    admin.end(),
    writer.end(),
    current.owner.end(),
    current.reader.end(),
    backup.owner.end(),
    backup.reader.end(),
  ]);
}
