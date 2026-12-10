// Local synthetic poll only. Neither the election request nor a connection
// URL selects the host, database or principal.
import { statSync } from "node:fs";
import { isAbsolute, normalize } from "node:path";
import type { ClientBase } from "pg";

export function pollName(value: string | undefined): string {
  if (!value || !/^[a-z_][a-z0-9_]{0,62}$/.test(value)) throw Error("invalid-poll-config");
  return value;
}

export function pollConfig(): {
  host: string;
  port: 5432;
  user: string;
  database: string;
  ssl: false;
  options: string;
  connectionTimeoutMillis: number;
} {
  const host = process.env["SV_POLL_SOCKET"];
  if (!host || !isAbsolute(host) || normalize(host) !== host || /\p{Cc}/u.test(host))
    throw Error("invalid-poll-config");
  try {
    if (!statSync(host).isDirectory()) throw Error("not-directory");
  } catch {
    throw Error("invalid-poll-config");
  }
  return {
    host,
    port: 5432,
    user: pollName(process.env["SV_POLL_USER"]),
    database: pollName(process.env["SV_POLL_DATABASE"]),
    ssl: false,
    // Override ambient PGOPTIONS even on the first catalog query.
    options: "-c search_path=pg_catalog,pg_temp",
    connectionTimeoutMillis: 10000,
  };
}

/** The migration owner checks the intended writer in the provisioning transaction.
 * Any membership is disallowed, including NOINHERIT and built-in admin roles. */
export async function checkPollRole(
  client: ClientBase,
  user: string,
  database: string,
): Promise<void> {
  const login = await client.query(
    `SELECT 1 FROM pg_catalog.pg_roles r, pg_catalog.pg_database d
     WHERE r.rolname::text = $1 AND r.rolcanlogin AND NOT r.rolsuper
       AND NOT r.rolbypassrls AND NOT r.rolcreaterole AND NOT r.rolcreatedb
       AND NOT r.rolreplication
       AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = r.oid)
       AND current_database()::text = $2 AND d.datname = current_database()
       AND d.datdba <> r.oid AND has_database_privilege(r.oid, d.oid, 'CONNECT')
       AND NOT has_database_privilege(r.oid, d.oid, 'CREATE')
       AND NOT EXISTS (SELECT FROM pg_catalog.pg_namespace
         WHERE nspname = 'public' AND has_schema_privilege(r.oid, oid, 'CREATE'))
       AND NOT pg_is_in_recovery() AND current_setting('transaction_read_only') = 'off'`,
    [user, database],
  );
  if (login.rowCount !== 1) throw Error("invalid-poll-login");
}

export async function checkPollLogin(
  client: ClientBase,
  user: string,
  database: string,
): Promise<void> {
  const direct = await client.query(
    `SELECT 1 WHERE session_user = current_user AND session_user::text = $1
       AND current_setting('row_security') = 'on'`,
    [user],
  );
  if (direct.rowCount !== 1) throw Error("invalid-poll-login");
  await checkPollRole(client, user, database);
}
