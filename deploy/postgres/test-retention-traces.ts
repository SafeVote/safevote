// Only deploy/test-postgres.sh supplies this disposable cluster. Give each
// trace its own ordinary login so the same election can start from scratch.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { replayRetention } from "../../specs/mbt/retention-runner.ts";
import { grantFormat2, openPostgresRecordingStore } from "./format2.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const connect = (user: string) =>
  new Pool({ host: socket, port: 5432, user, database: "postgres", ssl: false, max: 1 });

const owner = connect("sv_owner");
try {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  let count = 0;
  await replayRetention("PostgreSQL", async (_file, pins, initial) => {
    const role = "sv_retention_" + ++count;
    await owner.query("CREATE ROLE " + role + " LOGIN");
    await grantFormat2(owner, role);
    const writer = connect(role);
    try {
      const primary = await openPostgresRecordingStore(writer, pins, initial);
      return {
        primary,
        async readPrimary() {
          const result = await writer.query<{ history: Buffer; frozen: boolean }>(
            `SELECT h.history, f.size IS NOT NULL AS frozen FROM sv_format2.history h
             LEFT JOIN sv_format2.frozen f USING (tenant,definition,code,size,root)
             WHERE h.tenant=session_user AND h.definition=$1 AND h.code=$2
             ORDER BY h.size DESC LIMIT 1`,
            [pins.definition, pins.election],
          );
          const row = result.rows[0];
          assert(row);
          return row;
        },
        reopen: () => openPostgresRecordingStore(writer, pins),
        async restoreOpen() {
          const restored = await owner.query(
            "DELETE FROM sv_format2.frozen WHERE tenant=$1 AND definition=$2 AND code=$3",
            [role, pins.definition, pins.election],
          );
          assert.equal(restored.rowCount, 1);
        },
        close: () => writer.end(),
      };
    } catch (error) {
      await writer.end();
      throw error;
    }
  });
} finally {
  await owner.end();
}
