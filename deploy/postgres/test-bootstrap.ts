// Only run via ./deploy/test-postgres.sh. Exercise the image's shell, SQL and
// HBA replacement even on developer machines with server binaries but no psql.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { checkPollLogin } from "./poll-config.ts";

const host = process.argv[2] ?? "";
assert.match(host, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const connection = { host, port: 5432, ssl: false, user: "sv_owner", database: "postgres" };
const database = "sv_poll_db";
const owner = "sv_poll_owner";
const writer = "sv_poll";

// Replace only the client transport. CREATE DATABASE must run outside the
// implicit transaction for the preceding statements in the here-document.
async function sql(args: string[]) {
  const db = args[args.indexOf("-d") + 1];
  assert(db === "postgres" || db === database);
  const client = new Client({ ...connection, database: db });
  await client.connect();
  try {
    const command = args.indexOf("-c");
    const source = command < 0 ? readFileSync(0, "utf8") : args[command + 1];
    assert(source);
    for (const statement of source.split(/\n(?=CREATE DATABASE )/i)) await client.query(statement);
  } finally {
    await client.end();
  }
}

const data = join(host, "data");
const hba = join(data, "pg_hba.conf");
function initialize() {
  const script = readFileSync(
    new URL("../container/init-poll.sh", import.meta.url),
    "utf8",
  ).replaceAll("/run/secrets/", host + "/");
  return spawnSync("sh", ["-c", 'psql() { "$NODE" "$TEST" "$SOCKET" --sql "$@"; }\n' + script], {
    env: {
      PGDATA: data,
      NODE: process.execPath,
      TEST: fileURLToPath(import.meta.url),
      SOCKET: host,
      PATH: "/usr/bin:/bin",
    },
    timeout: 20000,
  }).status;
}

async function test() {
  const admin = new Client(connection);
  await admin.connect();
  const password = randomBytes(32).toString("hex");
  const secret = randomBytes(32).toString("hex");
  try {
    const server = await admin.query<{ data_directory: string }>("SHOW data_directory");
    assert.equal(realpathSync(server.rows[0]?.data_directory ?? ""), realpathSync(data));
    writeFileSync(join(host, "owner"), password + "\n", { mode: 0o600 });
    for (const bad of [password, secret.slice(1), "Z" + secret.slice(1), secret + "\n\n"]) {
      writeFileSync(join(host, "writer"), bad, { mode: 0o600 });
      assert.equal(initialize(), 1);
      assert.equal(readFileSync(hba, "utf8").trim(), "local all all reject");
    }
    writeFileSync(join(host, "writer"), secret, { mode: 0o600 });
    assert.equal(initialize(), 0);
    assert.equal(readFileSync(hba, "utf8").trim(), "local all all scram-sha-256");
    const roles =
      await admin.query(`SELECT FROM pg_roles WHERE rolname IN ('sv_poll_owner','sv_poll')
      AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)`);
    assert.equal(roles.rowCount, 2);
    const loaded = await admin.query<{ stamp: string }>(
      "SELECT pg_conf_load_time()::text AS stamp",
    );
    await admin.query("SELECT pg_reload_conf()");
    for (let i = 0; ; i++) {
      const result = await admin.query("SELECT 1 WHERE pg_conf_load_time() > $1::timestamptz", [
        loaded.rows[0]?.stamp,
      ]);
      if (result.rowCount) break;
      assert(i < 100, "PostgreSQL did not reload its configuration");
      await delay(20);
    }
  } finally {
    await admin.end();
  }

  for (const user of [owner, writer]) {
    const wrong = new Client({ ...connection, database, user, password: "wrong" });
    try {
      await assert.rejects(wrong.connect(), { code: "28P01" });
    } finally {
      await wrong.end();
    }
  }
  const provision = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("provision-poll.ts", import.meta.url))],
    {
      env: {
        SV_POLL_SOCKET: host,
        SV_POLL_DATABASE: database,
        SV_POLL_OWNER: owner,
        SV_POLL_USER: writer,
        PGPASSWORD: password,
      },
      timeout: 20000,
    },
  );
  assert.equal(provision.status, 0);
  const app = new Client({ ...connection, database, user: writer, password: secret });
  await app.connect();
  try {
    await checkPollLogin(app, writer, database);
    const schema = await app.query(`SELECT FROM pg_namespace WHERE nspname='sv_format2'
      AND nspowner='sv_poll_owner'::regrole AND NOT has_schema_privilege(oid,'CREATE')`);
    assert.equal(schema.rowCount, 1);
    await app.query("SELECT FROM sv_format2.history");
  } finally {
    await app.end();
  }
  const log = readFileSync(join(host, "server.log"), "utf8");
  assert(!log.includes(password) && !log.includes(secret));
  console.log(
    "Checked the poll bootstrap, socket SCRAM, owner provisioning and restricted writer.",
  );
}

if (process.argv[3] === "--sql") await sql(process.argv.slice(4));
else await test();
