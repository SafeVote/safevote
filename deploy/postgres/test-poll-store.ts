// Only run via deploy/test-postgres.sh, against its private disposable cluster.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, Pool } from "pg";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { verifyHead } from "../../remote/format2/recording.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { grantFormat2, openPostgresRecordingStore as open } from "./format2.ts";
import { checkReaderLogin } from "./poll-config.ts";
import { connectPollStore } from "./poll-store.ts";
import { replayPoll } from "./ordinary-replay-fixture.ts";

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
  await grantFormat2(owner, "sv_poll", "guarded");
  await grantFormat2(owner, "sv_other");
  await reject("sv_other");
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
      "REVOKE EXECUTE ON FUNCTION sv_format2.save_guarded FROM sv_poll",
      "GRANT EXECUTE ON FUNCTION sv_format2.save_guarded TO sv_poll",
    ],
    [
      "GRANT EXECUTE ON FUNCTION sv_format2.save TO sv_poll",
      "REVOKE EXECUTE ON FUNCTION sv_format2.save FROM sv_poll",
    ],
    [
      "GRANT EXECUTE ON FUNCTION sv_format2.freeze TO sv_poll",
      "REVOKE EXECUTE ON FUNCTION sv_format2.freeze FROM sv_poll",
    ],
    [
      "REVOKE EXECUTE ON FUNCTION sv_format2.freeze_guarded FROM sv_poll; GRANT EXECUTE ON FUNCTION sv_format2.freeze TO sv_poll",
      "REVOKE EXECUTE ON FUNCTION sv_format2.freeze FROM sv_poll; GRANT EXECUTE ON FUNCTION sv_format2.freeze_guarded TO sv_poll",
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
  const login = { host: socket, port: 5432, database: "postgres", ssl: false };
  const head = await verifyHead(pins, valid);
  const writer = await connectPollStore();
  assert.equal(writer.writer, "sv_poll");
  const authority = openSqliteCustody(join(socket, "reservation.sqlite"), pins, {
    writer: writer.writer,
    head,
  });
  const binding = { writer: writer.writer, authority };
  const wrong = { writer: "sv_other", authority };
  const path = join(socket, "prefix.sqlite");
  const prefix = await openPrefix(path, pins, valid);
  try {
    await assert.rejects(writer.open(pins, stale, binding));
    // @ts-expect-error A JavaScript caller must supply the binding at creation.
    await assert.rejects(writer.open(pins, valid), /custody-mismatch/);
    await assert.rejects(writer.open(pins, valid, wrong), /custody-mismatch/);
    const store = withRetention(await writer.open(pins, valid, binding), pins, prefix);
    try {
      await assert.rejects(writer.replay(pins, path), /not-frozen/);
      await assert.rejects(writer.open(pins, valid, binding), /election-exists/);
      assert.deepEqual((await store.head()).history, valid);
      await store.freeze(head);
      assert.equal(authority.snapshot().freeze, "frozen");
      await assert.rejects(writer.replay(pins, path), /journal-incomplete/);
    } finally {
      store.close();
    }
    // @ts-expect-error A JavaScript caller must also supply it on reopen.
    await assert.rejects(writer.reopen(pins), /custody-mismatch/);
    await assert.rejects(writer.reopen(pins, wrong), /custody-mismatch/);
    const replacement = openSqliteCustody(join(socket, "substitute.sqlite"), pins, {
      writer: writer.writer,
      head,
    });
    try {
      await assert.rejects(
        writer.reopen(pins, { writer: writer.writer, authority: replacement }),
        /custody-mismatch/,
      );
    } finally {
      replacement.close();
    }
    (await writer.reopen(pins, binding)).close();
  } finally {
    prefix.close();
    await writer.close();
  }
  await writer.close();
  await assert.rejects(writer.open(pins, valid, binding), /store-closed/);
  await assert.rejects(writer.reopen(pins, binding), /store-closed/);
  await assert.rejects(writer.replay(pins, path), /store-closed/);

  // The ordinary adapter still works for another tenant with the same pins.
  const ordinary = new Pool({ ...login, user: "sv_other" });
  try {
    const store = await open(ordinary, pins, valid);
    try {
      await assert.rejects(replayPoll(ordinary, pins, valid), /not-frozen/);
      await store.freeze(head);
      await assert.rejects(replayPoll(ordinary, pins, stale), /retained-history-mismatch/);
      await assert.rejects(replayPoll(ordinary, pins, valid), /journal-incomplete/);
      // An ordinary election restored with a bound freeze must stop.
      await owner.query(
        "UPDATE sv_format2.frozen SET close_id=repeat('a',64),history_digest=encode(sha256($1),'hex') WHERE tenant='sv_other'",
        [valid],
      );
      await assert.rejects(store.head(), /custody-mismatch/);
      await assert.rejects(open(ordinary, pins), /custody-mismatch/);
      await owner.query(
        "UPDATE sv_format2.frozen SET close_id=NULL,history_digest=NULL WHERE tenant='sv_other'",
      );
    } finally {
      store.close();
    }
  } finally {
    await ordinary.end();
  }
  const tenants = await owner.query<{ tenant: string }>(
    "SELECT tenant FROM sv_format2.history ORDER BY tenant",
  );
  assert.deepEqual(
    tenants.rows.map((row) => row.tenant),
    ["sv_other", "sv_poll"],
  );

  // Reproduce the grant signatures of stopped copies. Neither prior
  // generation may reopen for writing. A partial upgrade matches neither.
  const direct = new Pool({ ...login, user: "sv_poll" });
  const reopen = () => open(direct, pins, undefined, binding);
  const guarded = await reopen();
  const reader = new Client({
    host: socket,
    port: 5432,
    database: "postgres",
    user: "sv_poll",
    ssl: false,
    options: "-c default_transaction_read_only=on",
  });
  await reader.connect();
  try {
    const inspect = () => checkReaderLogin(reader, "sv_poll", "postgres");
    await inspect();
    // Both earlier close schemas had all ten writer signatures. Missing
    // either private helper must stop guarded work before any intent.
    for (const [name, args] of [
      ["guarded_stage_valid", "text,bytea,bytea"],
      ["guarded_close_stages", ""],
    ] as const) {
      const helper = `sv_format2.${name}(${args})`;
      assert.deepEqual(
        (await reader.query("SELECT has_function_privilege($1,'EXECUTE') AS granted", [helper]))
          .rows,
        [{ granted: false }],
      );
      await owner.query(`ALTER FUNCTION ${helper} RENAME TO prior_helper`);
      await assert.rejects(guarded.head(), /custody-unsupported/);
      await assert.rejects(reopen(), /custody-unsupported/);
      assert.equal(authority.closeBinding(), null);
      await inspect();
      const supervised = await connectPollStore();
      try {
        await assert.rejects(supervised.reopen(pins, binding), /custody-unsupported/);
      } finally {
        await supervised.close();
      }
      const prior = new Pool({ ...login, user: "sv_other" });
      try {
        (await open(prior, pins)).close();
      } finally {
        await prior.end();
      }
      await owner.query(`ALTER FUNCTION sv_format2.prior_helper(${args}) RENAME TO ${name}`);
    }
    // The direct adapter must check both the columns and the capabilities
    // on every lock, even when the pool was opened before the change.
    await owner.query("ALTER TABLE sv_format2.frozen RENAME COLUMN close_id TO old_id");
    await assert.rejects(guarded.head(), /custody-unsupported/);
    await owner.query("ALTER TABLE sv_format2.frozen RENAME COLUMN old_id TO close_id");
    await owner.query("REVOKE EXECUTE ON FUNCTION sv_format2.save_guarded FROM sv_poll");
    await assert.rejects(guarded.head(), /custody-unsupported/);
    await owner.query("GRANT EXECUTE ON FUNCTION sv_format2.save_guarded TO sv_poll");
    assert.deepEqual((await guarded.head()).history, valid);
    // Reproduce the complete ten-grant profile of existing stopped copies.
    await owner.query("GRANT EXECUTE ON FUNCTION sv_format2.freeze, sv_format2.save TO sv_poll");
    await inspect();
    await reject("sv_poll");
    await owner.query("DROP FUNCTION sv_format2.bind_guarded");
    await assert.rejects(guarded.head(), /custody-unsupported/);
    await reject("sv_poll");
    await assert.rejects(inspect(), /invalid-poll-login/);
    await owner.query(`
      DROP FUNCTION sv_format2.save_guarded, sv_format2.guarded_head,
        sv_format2.guarded_close_stages, sv_format2.guarded_stage_valid;
      ALTER TABLE sv_format2.frozen DROP COLUMN close_id, DROP COLUMN history_digest`);
    await reject("sv_poll");
    await inspect();

    // Direct guarded pools also need the binding capability before they
    // can start a transaction that records an independent close intent.
    await assert.rejects(reopen(), /custody-unsupported/);
    assert.equal(authority.closeBinding(), null);
    await owner.query("DROP FUNCTION sv_format2.freeze_guarded");
    await assert.rejects(inspect(), /invalid-poll-login/);

    // Before custody markers, provision had seven arguments. The reader
    // checks its identity and privileges without ever invoking it.
    await owner.query(`
      DROP FUNCTION sv_format2.provision;
      ALTER TABLE sv_format2.election DROP COLUMN custody;
      CREATE FUNCTION sv_format2.provision(text,text,integer,text,bytea,bigint,bigint)
        RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
        AS $$ BEGIN RAISE EXCEPTION 'inspection-only'; END $$;
      REVOKE EXECUTE ON FUNCTION sv_format2.provision FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION sv_format2.provision TO sv_poll`);
    await reject("sv_poll");
    await inspect();
  } finally {
    guarded.close();
    authority.close();
    await direct.end();
    await reader.end();
  }
} finally {
  await owner.end();
}
console.log(
  "Poll writer checked direct logins, grants, signed history and independent tenant rows.",
);
