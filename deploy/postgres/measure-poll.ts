// Only through deploy/test-postgres.sh. Provision a fresh database and pass
// just the guarded writer login to the same load driver used for SQLite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { measurePoll } from "../../tests/measure-poll.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
assert(lstatSync(socket).isDirectory());
const data = join(socket, "data");
const pid = Number(readFileSync(join(data, "postmaster.pid"), "utf8").split("\n")[0]);
assert(Number.isSafeInteger(pid) && pid > 0);
const owner = new Pool({
  host: socket,
  port: 5432,
  user: "sv_owner",
  database: "postgres",
  ssl: false,
  options: "-c search_path=pg_catalog,pg_temp",
});
const env = { SV_POLL_SOCKET: socket, SV_POLL_USER: "sv_poll", SV_POLL_DATABASE: "sv_poll_db" };
let version: string;
try {
  const result = await owner.query<{ directory: string; version: string }>(
    "SELECT current_setting('data_directory') AS directory, current_setting('server_version') AS version",
  );
  const info = result.rows[0];
  assert(info && realpathSync(info.directory) === realpathSync(data));
  version = info.version;
  await owner.query("CREATE ROLE sv_poll LOGIN; CREATE ROLE sv_poll_owner LOGIN");
  await owner.query("CREATE DATABASE sv_poll_db OWNER sv_poll_owner");
} finally {
  await owner.end();
}
execFileSync(process.execPath, ["deploy/postgres/provision-poll.ts"], {
  env: { ...env, SV_POLL_OWNER: "sv_poll_owner" },
});

// After the poll closes, reconnect using only its ordinary login. Check
// durable outcomes without selecting any packet, signature or voter data.
async function checkStored(accepted: number) {
  const writer = new Pool({
    host: socket,
    port: 5432,
    user: env.SV_POLL_USER,
    database: env.SV_POLL_DATABASE,
    ssl: false,
    options: "-c search_path=pg_catalog,pg_temp -c default_transaction_read_only=on",
  });
  try {
    const result = await writer.query(
      `
      SELECT (SELECT count(*) FROM sv_format2.election WHERE custody <> 'ordinary') = 1 AS guarded,
             (SELECT count(*) FROM sv_format2.history) = $1::integer + 1 AS extended,
             count(*) = $1 AND count(*) FILTER (WHERE octet_length(note) > 0 AND octet_length(credential) = 0) = $1 AS witnessed
        FROM sv_format2.slots`,
      [accepted],
    );
    assert.deepEqual(result.rows, [{ guarded: true, extended: true, witnessed: true }]);
  } finally {
    await writer.end();
  }
}
await measurePoll(process.argv.slice(3), { pid, version, env, checkStored });
