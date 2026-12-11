import assert from "node:assert/strict";
import { checkClockRepair } from "../../tests/recover-clock.ts";
import { grantFormat2, openPostgresRecordingStore, recoverPostgresClock } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const writer = "sv_recover";
const owner = connect("sv_owner");
const pool = connect(writer);
try {
  await install(owner);
  await owner.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    CREATE ROLE sv_recover LOGIN;
    CREATE TABLE sv_format2.test_clock (seconds bigint NOT NULL);
    INSERT INTO sv_format2.test_clock VALUES (0);
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT seconds FROM sv_format2.test_clock $$`);
  await grantFormat2(owner, writer, "guarded");
  await checkClockRepair(socket, writer, {
    open: (pins, history, binding) => openPostgresRecordingStore(pool, pins, history, binding),
    repair: (pins, binding, prefix, prior) =>
      recoverPostgresClock(pool, pins, binding, prefix, prior),
    async setTime(time) {
      await owner.query("UPDATE sv_format2.test_clock SET seconds=$1", [time]);
    },
    async high() {
      const result = await pool.query<{ high: string }>("SELECT high FROM sv_format2.election");
      return Number(result.rows[0]?.high);
    },
    async replaceNote(position, note) {
      const changed = await owner.query("UPDATE sv_format2.slots SET note=$1 WHERE position=$2", [
        note,
        position,
      ]);
      assert.equal(changed.rowCount, 1);
    },
  });
  console.log("PostgreSQL stopped clock repair checked on the restricted writer login.");
} finally {
  await Promise.all([owner.end(), pool.end()]);
}
