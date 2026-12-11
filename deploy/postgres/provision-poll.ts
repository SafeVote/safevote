// One shot, local synthetic poll only. The database and both logins must
// already exist. The poll itself never needs the owner's credentials.
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { grantFormat2InTransaction } from "./format2.ts";
import { checkPollRole, checkWriterGrants, pollConfig, pollName } from "./poll-config.ts";

// The standalone migration owns its transaction. Here the same statements
// must commit together with the writer grants. Fail if its wrapper changes.
function migration(): string {
  const sql = readFileSync(new URL("002_format2.sql", import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
  const body = /^(?:--[^\n]*\n)*BEGIN;\n([\s\S]+)\nCOMMIT;\s*$/.exec(sql)?.[1];
  if (!body || /^(?:BEGIN|COMMIT|ROLLBACK);/m.test(body)) throw Error("invalid-migration");
  return body;
}

async function provision(): Promise<void> {
  const config = pollConfig();
  const owner = pollName(process.env["SV_POLL_OWNER"]);
  if (process.argv.length !== 2 || config.user === owner || config.database === "postgres")
    throw Error("invalid-poll-config");
  const pool = new Pool({ ...config, user: owner, max: 1 });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL search_path = pg_catalog, pg_temp; SET LOCAL synchronous_commit = on",
      );
      // An empty public schema and the standard plpgsql extension are normal.
      // Reject custom grants that could give other roles rights on new objects.
      const empty = await client.query(
        `SELECT 1 FROM pg_database d
         WHERE current_user = session_user AND session_user::text = $1
           AND d.datname = current_database() AND d.datname::text = $2 AND NOT d.datistemplate
           AND d.datdba = (SELECT oid FROM pg_roles WHERE rolname = current_user)
           AND NOT EXISTS (SELECT FROM pg_namespace n
             WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
               AND (n.nspname <> 'public' OR EXISTS (SELECT FROM pg_depend
                 WHERE refclassid = 'pg_namespace'::regclass AND refobjid = n.oid)))
           AND NOT EXISTS (SELECT FROM pg_extension WHERE extname <> 'plpgsql')
           AND NOT EXISTS (SELECT FROM pg_default_acl)
           AND NOT EXISTS (SELECT FROM pg_largeobject_metadata)
           AND NOT EXISTS (SELECT FROM pg_event_trigger)
           AND NOT EXISTS (SELECT FROM pg_publication)
           AND NOT EXISTS (SELECT FROM pg_foreign_server)`,
        [owner, config.database],
      );
      if (empty.rowCount !== 1) throw Error("not-empty-or-not-owner");
      await checkPollRole(client, config.user, config.database);
      await client.query(migration());
      await grantFormat2InTransaction(client, config.user, "guarded");
      await checkWriterGrants(client, config.user, "guarded");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
}

try {
  await provision();
  console.log("Provisioned the local Format 2 poll database.");
} catch {
  // PostgreSQL exceptions can include local names, paths and SQL.
  console.error("Poll setup failed. Check the local socket, empty database, owner and writer.");
  process.exitCode = 1;
}
