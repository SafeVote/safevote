// Only the disposable owner injects faults. Real recordings and journal
// reads use independent pools authenticated as the same ordinary writer.
import assert from "node:assert/strict";
import { guardedCanvass, writers, type JournalRow } from "../../tests/guarded-canvass.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { replayPoll } from "./ordinary-replay-fixture.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const owner = connect("sv_owner");
try {
  await install(owner, ...writers);
  await owner.query(`CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
    SET search_path=pg_catalog,pg_temp AS $$ SELECT 200::bigint $$;
    CREATE FUNCTION sv_format2.corrupt_predecessor() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE sv_format2.journal SET response=decode('00','hex')
        WHERE tenant=NEW.tenant AND definition=NEW.definition AND code=NEW.code AND stage=CASE NEW.stage
          WHEN 'close-witness' THEN 'canvass' WHEN 'counts' THEN 'guardians' ELSE 'counts' END;
      IF NOT FOUND THEN RAISE EXCEPTION 'missing-predecessor'; END IF;
      RETURN NEW;
    END $$`);
  await guardedCanvass("PostgreSQL", socket, async (_path, pins, initial, binding) => {
    const pool = connect(binding.writer);
    const raw = await openPostgresRecordingStore(pool, pins, initial, binding);
    const scope = [binding.writer, pins.definition, pins.election];
    return {
      raw,
      async rows() {
        return (
          await pool.query<JournalRow>(
            "SELECT stage,request,response FROM sv_format2.journal ORDER BY stage",
          )
        ).rows;
      },
      async refuseOrdinaryReplay(history: Buffer) {
        await assert.rejects(replayPoll(pool, pins, history), { message: "custody-unsupported" });
      },
      async corruptWrite(stage) {
        await owner.query(
          stage
            ? `CREATE TRIGGER corrupt AFTER INSERT ON sv_format2.journal
          FOR EACH ROW WHEN (NEW.stage='${stage}') EXECUTE FUNCTION sv_format2.corrupt_predecessor()`
            : "DROP TRIGGER corrupt ON sv_format2.journal",
        );
      },
      async remove(stage) {
        const result = await owner.query(
          "DELETE FROM sv_format2.journal WHERE tenant=$1 AND definition=$2 AND code=$3 AND stage=$4",
          [...scope, stage],
        );
        assert.equal(result.rowCount, 1);
      },
      async restore({ stage, request, response }) {
        const result = await owner.query(
          "INSERT INTO sv_format2.journal(tenant,definition,code,stage,request,response) VALUES($1,$2,$3,$4,$5,$6)",
          [...scope, stage, request, response],
        );
        assert.equal(result.rowCount, 1);
      },
      close: () => pool.end(),
    };
  });
} finally {
  await owner.end();
}
