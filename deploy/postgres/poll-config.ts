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
  await checkRole(client, user, database, "off");
}

async function checkRole(
  client: ClientBase,
  user: string,
  database: string,
  readOnly: "on" | "off",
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
       AND NOT pg_is_in_recovery() AND current_setting('transaction_read_only') = $3`,
    [user, database, readOnly],
  );
  if (login.rowCount !== 1) throw Error("invalid-poll-login");
}

export async function checkPollLogin(
  client: ClientBase,
  user: string,
  database: string,
): Promise<void> {
  await checkDirect(client, user);
  await checkPollRole(client, user, database);
}

async function checkDirect(client: ClientBase, user: string): Promise<void> {
  const direct = await client.query(
    `SELECT 1 WHERE session_user = current_user AND session_user::text = $1
       AND current_setting('row_security') = 'on'`,
    [user],
  );
  if (direct.rowCount !== 1) throw Error("invalid-poll-login");
}

/** A stopped copy may have all function grants revoked. Keep the original
 * tenant login, RLS and table restrictions, and require a read-only session. */
export async function checkReaderLogin(
  client: ClientBase,
  user: string,
  database: string,
): Promise<void> {
  await checkDirect(client, user);
  await checkRole(client, user, database, "on");
  await checkGrants(client, user, "reader");
}

/** After checkPollRole or checkPollLogin, inspect the named writer's grants.
 * Only the writer's own connection can check row_security_active. The owner
 * checks the table flags and the writer's role restrictions separately. */
export async function checkWriterGrants(
  client: ClientBase,
  user: string,
  scope: "all" | "guarded" = "all",
): Promise<void> {
  await checkGrants(client, user, scope);
}

async function checkGrants(
  client: ClientBase,
  user: string,
  scope: "reader" | "all" | "guarded",
): Promise<void> {
  const grants = await client.query(
    `SELECT 1 FROM pg_catalog.pg_namespace n, pg_catalog.pg_roles r,
       (SELECT to_regprocedure('sv_format2.freeze_guarded(text,text,integer,text,text)') AS freeze_fn,
               to_regprocedure('sv_format2.bind_guarded(text,text,integer,text,text,text,text)') AS bind_fn,
               to_regprocedure('sv_format2.save_guarded(text,text,integer,text,text,text,text,bytea,bytea)') AS save_fn) guarded
     WHERE r.rolname::text = $1 AND n.nspname = 'sv_format2'
       AND n.nspowner <> r.oid AND has_schema_privilege(r.oid, n.oid, 'USAGE')
       AND NOT has_schema_privilege(r.oid, n.oid, 'CREATE,USAGE WITH GRANT OPTION')
       AND (SELECT count(*) = 5 AND bool_and(
              c.relowner <> r.oid AND c.relrowsecurity
              AND (r.rolname <> current_user OR row_security_active(c.oid))
              AND has_table_privilege(r.oid, c.oid, 'SELECT')
              AND NOT has_any_column_privilege(r.oid, c.oid, 'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
              AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) a
                WHERE a.grantee IN (0, r.oid) AND (a.privilege_type <> 'SELECT' OR a.is_grantable)))
            FROM pg_catalog.pg_class c WHERE c.relnamespace = n.oid AND c.relkind = 'r'
              AND c.relname IN ('election','history','slots','frozen','journal'))
       AND (SELECT ($2::boolean AND count(*) = 0) OR (
              -- Readers also accept a complete guarded-only grant set. A
              -- partial upgrade cannot substitute an ordinary close function.
              (($3::boolean OR $2) AND count(*) = 8 AND bool_and(p.oid NOT IN (
                 'sv_format2.freeze(text,text,integer,text)'::regprocedure,
                 'sv_format2.save(text,text,text,bytea,bytea)'::regprocedure)))
              OR (NOT $3 AND count(*) =
                CASE WHEN $2 AND guarded.bind_fn IS NULL AND guarded.save_fn IS NULL THEN
                  CASE WHEN guarded.freeze_fn IS NULL THEN 7 ELSE 8 END
                ELSE 10 END)
            ) AND bool_and(
              p.proowner <> r.oid AND p.prosecdef AND NOT has_function_privilege(r.oid, p.oid, 'EXECUTE WITH GRANT OPTION')
              AND p.oid IN (
                -- Only the stopped-copy reader may inspect a pre-marker database.
                coalesce(CASE WHEN $2 AND guarded.freeze_fn IS NULL
                  THEN to_regprocedure('sv_format2.provision(text,text,integer,text,bytea,bigint,bigint)')
                  ELSE to_regprocedure('sv_format2.provision(text,text,integer,text,bytea,bigint,bigint,text)')
                  END, 0::regprocedure),
                'sv_format2.observe_window(text,text,boolean)'::regprocedure,
                'sv_format2.lock_election(text,text)'::regprocedure,
                'sv_format2.reserve(text,text,integer,bytea,bytea)'::regprocedure,
                'sv_format2.complete(text,text,integer,bytea,bytea,bytea,text,bytea)'::regprocedure,
                'sv_format2.freeze(text,text,integer,text)'::regprocedure,
                coalesce(guarded.freeze_fn, 0::regprocedure),
                coalesce(guarded.bind_fn, 0::regprocedure),
                coalesce(guarded.save_fn, 0::regprocedure),
                'sv_format2.save(text,text,text,bytea,bytea)'::regprocedure))
            FROM pg_catalog.pg_proc p WHERE p.pronamespace = n.oid AND has_function_privilege(r.oid, p.oid, 'EXECUTE'))`,
    [user, scope === "reader", scope === "guarded"],
  );
  if (grants.rowCount !== 1) throw Error("invalid-poll-login");
}
