// Disposable PostgreSQL cluster only. Clone the whole database, including
// the writer's grants, before the cutoff changes the primary clock row.
import assert from "node:assert/strict";
import { join } from "node:path";
import { Pool } from "pg";
import { checkRestoredWindow } from "../../tests/retained-window.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";
import { transferWriter } from "./transfer.ts";

const source = "sv_original";
const destination = "sv_successor";
const admin = connect("sv_owner");
function openPools(database: string) {
  // CREATE DATABASE ... TEMPLATE needs all prior clients disconnected.
  const pool = (user: string) =>
    new Pool({ host: socket, port: 5432, user, database, ssl: false, maxUses: 1 });
  return { owner: pool("sv_owner"), writer: pool(source) };
}
const current = openPools("sv_current");
const backup = openPools("sv_backup");
const copies = { current, backup };

try {
  await admin.query("CREATE DATABASE sv_current");
  await install(current.owner, source, destination);
  await current.owner.query(`
    CREATE TABLE sv_format2.test_clock (seconds bigint NOT NULL);
    INSERT INTO sv_format2.test_clock VALUES (0);
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT seconds FROM sv_format2.test_clock $$;
  `);
  await checkRestoredWindow(join(socket, "prefix.sqlite"), {
    async open(copy, now, pins, initial) {
      const { owner, writer } = copies[copy];
      await owner.query("UPDATE sv_format2.test_clock SET seconds=$1", [now]);
      return openPostgresRecordingStore(writer, pins, initial);
    },
    async snapshot() {
      await admin.query("CREATE DATABASE sv_backup TEMPLATE sv_current");
    },
    async checkEmpty(copy, high) {
      const { writer } = copies[copy];
      assert.deepEqual((await writer.query("SELECT high FROM sv_format2.election")).rows, [
        { high: String(high) },
      ]);
      assert.equal((await writer.query("SELECT 1 FROM sv_format2.slots")).rowCount, 0);
    },
    async checkTransfer(pins, prefix) {
      await assert.rejects(
        transferWriter(backup.owner, pins, source, destination, prefix),
        /stale-prefix/,
      );
      const moved = await backup.owner.query("SELECT 1 FROM sv_format2.election WHERE tenant=$1", [
        destination,
      ]);
      assert.equal(moved.rowCount, 0);
    },
  });
  console.log("PostgreSQL: the retained cutoff blocks a same-head restore and writer transfer");
} finally {
  await Promise.all([
    admin.end(),
    current.owner.end(),
    current.writer.end(),
    backup.owner.end(),
    backup.writer.end(),
  ]);
}
