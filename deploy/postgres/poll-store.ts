// Synthetic poll writer. The trusted migration owner installs 002_format2.sql
// separately. Every new physical connection must have the tenant's own login
// and the read / function-only grants from grantFormat2.
import { Pool, type ClientBase } from "pg";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Pins } from "../../remote/format2/recording.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { checkPollLogin, pollConfig } from "./poll-config.ts";
import { replayPoll } from "./replay.ts";

async function checkWriter(client: ClientBase, user: string, database: string): Promise<void> {
  await checkPollLogin(client, user, database);
  const grants = await client.query(
    `SELECT 1 FROM pg_catalog.pg_namespace n, pg_catalog.pg_roles r
     WHERE r.rolname = session_user AND n.nspname = 'sv_format2'
       AND n.nspowner <> r.oid AND has_schema_privilege(n.oid, 'USAGE')
       AND NOT has_schema_privilege(n.oid, 'CREATE,USAGE WITH GRANT OPTION')
       AND (SELECT count(*) = 5 AND bool_and(
              c.relowner <> r.oid AND row_security_active(c.oid)
              AND has_table_privilege(c.oid, 'SELECT')
              AND NOT has_any_column_privilege(c.oid, 'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
              AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) a
                WHERE a.grantee IN (0, r.oid) AND (a.privilege_type <> 'SELECT' OR a.is_grantable)))
            FROM pg_catalog.pg_class c WHERE c.relnamespace = n.oid AND c.relkind = 'r'
              AND c.relname IN ('election','history','slots','frozen','journal'))
       AND (SELECT count(*) = 6 AND bool_and(
              p.proowner <> r.oid AND p.prosecdef AND NOT has_function_privilege(p.oid, 'EXECUTE WITH GRANT OPTION')
              AND p.oid IN (
                'sv_format2.provision(text,text,integer,text,bytea)'::regprocedure,
                'sv_format2.lock_election(text,text)'::regprocedure,
                'sv_format2.reserve(text,text,integer,bytea,bytea)'::regprocedure,
                'sv_format2.complete(text,text,integer,bytea,bytea,bytea,text,bytea)'::regprocedure,
                'sv_format2.freeze(text,text,integer,text)'::regprocedure,
                'sv_format2.save(text,text,text,bytea,bytea)'::regprocedure))
            FROM pg_catalog.pg_proc p WHERE p.pronamespace = n.oid AND has_function_privilege(p.oid, 'EXECUTE'))`,
  );
  if (grants.rowCount !== 1) throw Error("invalid-poll-login");
}

export async function connectPollStore(): Promise<{
  open: (pins: Pins, history: Buffer) => Promise<RecordingStore>;
  reopen: (pins: Pins) => Promise<RecordingStore>;
  replay: (pins: Pins, retained: Buffer) => Promise<Buffer>;
  close: () => Promise<void>;
}> {
  const config = pollConfig();
  const pool = new Pool({
    ...config,
    // pg-pool waits for this promise before admitting each connection.
    onConnect(client) {
      return checkWriter(client, config.user, config.database);
    },
  });
  // pg removes a disconnected idle client. Its replacement is checked again.
  pool.on("error", () => {});
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= pool.end());
  try {
    (await pool.connect()).release();
  } catch {
    await close();
    throw Error("invalid-poll-login");
  }
  return {
    async open(pins, history) {
      if (closing) throw Error("store-closed");
      if (!Buffer.isBuffer(history)) throw Error("missing-history");
      return openPostgresRecordingStore(pool, pins, history);
    },
    async reopen(pins) {
      if (closing) throw Error("store-closed");
      return openPostgresRecordingStore(pool, pins);
    },
    async replay(pins, retained) {
      if (closing) throw Error("store-closed");
      return replayPoll(pool, pins, retained);
    },
    close,
  };
}
