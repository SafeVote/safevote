// Run under deploy/test-postgres.sh with its disposable tenant and socket.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { countSignerRecorder, writer } from "../../tests/count-signer-recorder.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const dir = mkdtempSync(join(socket, "count-signer-"));
const owner = connect("sv_owner");
const pool = connect(writer);
try {
  await install(owner, writer);
  await countSignerRecorder(
    dir,
    () => (pins, initial, binding) => openPostgresRecordingStore(pool, pins, initial, binding),
    "external",
    [],
    {
      async read(pins) {
        const result = await owner.query<{ response: Buffer }>(
          "SELECT response FROM sv_format2.journal WHERE tenant=$1 AND definition=$2 AND code=$3 AND stage='counts'",
          [writer, pins.definition, pins.election],
        );
        return result.rows[0]?.response;
      },
      async rollback(pins) {
        const scope = [writer, pins.definition, pins.election];
        const removed = await owner.query<{ request: Buffer; response: Buffer }>(
          "DELETE FROM sv_format2.journal WHERE tenant=$1 AND definition=$2 AND code=$3 AND stage='counts' RETURNING request,response",
          scope,
        );
        const row = removed.rows[0];
        assert(row && removed.rowCount === 1);
        return async () => {
          await owner.query(
            "INSERT INTO sv_format2.journal(tenant,definition,code,stage,request,response) VALUES($1,$2,$3,'counts',$4,$5)",
            [...scope, row.request, row.response],
          );
        };
      },
    },
  );
  console.log(
    "PostgreSQL retained both signed contest rows and refused a shorter independent count prefix.",
  );
} finally {
  await pool.end();
  await owner.end();
  rmSync(dir, { recursive: true, force: true });
}
