// Only run via deploy/test-postgres.sh, against its private disposable cluster.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { grantFormat2 } from "./format2.ts";
import { connectPollStore } from "./poll-store.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const env = {
  SV_POLL_USER: "sv_poll",
  SV_POLL_DATABASE: "postgres",
  SV_POLL_SOCKET: socket,
};
Object.assign(process.env, env);
for (const name of Object.keys(env)) {
  delete process.env[name];
  await assert.rejects(connectPollStore(), /invalid-poll-config/);
  Object.assign(process.env, env);
}
for (const invalid of [
  { SV_POLL_SOCKET: "localhost" },
  { SV_POLL_SOCKET: "postgres://localhost" },
  { SV_POLL_SOCKET: socket + "/../wrong" },
  { SV_POLL_SOCKET: socket + "/server.log" },
  { SV_POLL_USER: "sv_poll other" },
  { SV_POLL_USER: "a".repeat(64) },
  { SV_POLL_DATABASE: "postgres?options=role" },
]) {
  Object.assign(process.env, invalid);
  await assert.rejects(connectPollStore(), /invalid-poll-config/);
  Object.assign(process.env, env);
}
const owner = new Pool({
  host: socket,
  port: 5432,
  database: "postgres",
  user: "sv_owner",
  ssl: false,
});
async function reject(user: string) {
  process.env["SV_POLL_USER"] = user;
  await assert.rejects(connectPollStore(), /invalid-poll-login/);
  Object.assign(process.env, env);
}
try {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  await owner.query("CREATE ROLE sv_poll LOGIN; CREATE ROLE sv_other LOGIN");
  await reject("sv_owner");
  await reject("sv_missing");
  await reject("sv_poll");
  await grantFormat2(owner, "sv_poll");
  await grantFormat2(owner, "sv_other");
  await (await connectPollStore()).close();

  // Each alteration affects an otherwise fully provisioned writer.
  for (const [change, restore] of [
    ["ALTER ROLE sv_poll BYPASSRLS", "ALTER ROLE sv_poll NOBYPASSRLS"],
    ["ALTER ROLE sv_poll CREATEROLE", "ALTER ROLE sv_poll NOCREATEROLE"],
    ["ALTER ROLE sv_poll CREATEDB", "ALTER ROLE sv_poll NOCREATEDB"],
    ["ALTER ROLE sv_poll REPLICATION", "ALTER ROLE sv_poll NOREPLICATION"],
    ["GRANT sv_other TO sv_poll", "REVOKE sv_other FROM sv_poll"],
    [
      "GRANT CREATE ON DATABASE postgres TO sv_poll",
      "REVOKE CREATE ON DATABASE postgres FROM sv_poll",
    ],
    [
      "ALTER SCHEMA sv_format2 OWNER TO sv_poll",
      "ALTER SCHEMA sv_format2 OWNER TO sv_owner; GRANT USAGE ON SCHEMA sv_format2 TO sv_poll",
    ],
    [
      "GRANT CREATE ON SCHEMA sv_format2 TO sv_poll",
      "REVOKE CREATE ON SCHEMA sv_format2 FROM sv_poll",
    ],
    [
      "GRANT DELETE ON sv_format2.journal TO sv_poll",
      "REVOKE DELETE ON sv_format2.journal FROM sv_poll",
    ],
    [
      "GRANT UPDATE(root) ON sv_format2.history TO sv_poll",
      "REVOKE UPDATE(root) ON sv_format2.history FROM sv_poll",
    ],
    [
      "ALTER TABLE sv_format2.slots DISABLE ROW LEVEL SECURITY",
      "ALTER TABLE sv_format2.slots ENABLE ROW LEVEL SECURITY",
    ],
    [
      "REVOKE SELECT ON sv_format2.frozen FROM sv_poll",
      "GRANT SELECT ON sv_format2.frozen TO sv_poll",
    ],
    [
      "REVOKE EXECUTE ON FUNCTION sv_format2.save FROM sv_poll",
      "GRANT EXECUTE ON FUNCTION sv_format2.save TO sv_poll",
    ],
    [
      "GRANT EXECUTE ON FUNCTION sv_format2.writable TO sv_poll",
      "REVOKE EXECUTE ON FUNCTION sv_format2.writable FROM sv_poll",
    ],
  ] as const) {
    await owner.query(change);
    await reject("sv_poll");
    await owner.query(restore);
    await (await connectPollStore()).close();
  }

  const { pin, election, valid, stale } = amendedFixture();
  const pins = { definition: pin, election };
  for (const user of ["sv_poll", "sv_other"]) {
    process.env["SV_POLL_USER"] = user;
    const writer = await connectPollStore();
    try {
      await assert.rejects(writer.open(pins, stale));
      const store = await writer.open(pins, valid);
      try {
        await assert.rejects(writer.replay(pins, valid), /not-frozen/);
        const head = await store.head();
        assert(head.history.equals(valid));
        await store.freeze(head);
        await assert.rejects(writer.replay(pins, stale), /retained-history-mismatch/);
        await assert.rejects(writer.replay(pins, valid), /journal-incomplete/);
        await assert.rejects(writer.open(pins, valid), /election-exists/);
      } finally {
        store.close();
      }
    } finally {
      await writer.close();
    }
    await writer.close();
    await assert.rejects(writer.open(pins, valid), /store-closed/);
    await assert.rejects(writer.replay(pins, valid), /store-closed/);
  }
  const tenants = await owner.query<{ tenant: string }>(
    "SELECT tenant FROM sv_format2.history ORDER BY tenant",
  );
  assert.deepEqual(
    tenants.rows.map((row) => row.tenant),
    ["sv_other", "sv_poll"],
  );
} finally {
  await owner.end();
}
console.log(
  "Poll writer checked direct logins, grants, signed history and independent tenant rows.",
);
