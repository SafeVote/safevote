// The caller establishes the disposable Unix-socket cluster with test-postgres.sh.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { activatePostgresWindow, grantFormat2, openPostgresRecordingStore } from "./format2.ts";
import type { IndexStore } from "../../tests/measure-index-service.ts";

export async function indexPostgresStore(socket: string): Promise<IndexStore> {
  assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
  const config = { host: socket, port: 5432, database: "postgres", ssl: false, max: 1 };
  const writer = "sv_index_writer";
  const owner = new Pool({ ...config, user: "sv_owner" });
  const pool = new Pool({ ...config, user: writer });
  async function close() {
    await Promise.all([owner.end(), pool.end()]);
  }
  try {
    const result = await owner.query<{ path: string }>(
      "SELECT current_setting('data_directory') AS path",
    );
    const row = result.rows[0];
    assert(row);
    assert.equal(realpathSync(row.path), realpathSync(join(socket, "data")));
    await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
    await owner.query(`CREATE ROLE sv_index_writer LOGIN;
      CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT 150::bigint $$`);
    await grantFormat2(owner, writer, "guarded");
    return {
      writer,
      open: (pins, history, custody) => openPostgresRecordingStore(pool, pins, history, custody),
      activate: (pins, custody, prefix, marker) =>
        activatePostgresWindow(owner, pins, custody, prefix, marker),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
