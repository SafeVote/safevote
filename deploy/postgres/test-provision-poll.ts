// Use only inside ./deploy/test-postgres.sh. The command under test creates
// neither the database nor its logins. Those belong to the cluster operator.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { checkWriterGrants } from "./poll-config.ts";

const host = process.argv[2] ?? "";
assert.match(host, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const database = "poll_test";
const owner = "poll_owner";
const writer = "poll_writer";
const command = fileURLToPath(new URL("provision-poll.ts", import.meta.url));
const connection = { host, port: 5432, ssl: false };
const bootstrap = new Pool({ ...connection, user: "sv_owner", database: "postgres" });
try {
  await bootstrap.query(`
    CREATE ROLE poll_owner LOGIN;
    CREATE ROLE poll_writer LOGIN;
    CREATE ROLE poll_other LOGIN;
    CREATE ROLE poll_elevated LOGIN CREATEDB;
    CREATE ROLE poll_indirect LOGIN NOINHERIT;
    GRANT poll_owner TO poll_indirect;
    CREATE ROLE poll_disabled NOLOGIN`);
  await bootstrap.query("CREATE DATABASE poll_test OWNER poll_owner");
} finally {
  await bootstrap.end();
}

function setup(overrides: Record<string, string> = {}, args: string[] = []): Promise<boolean> {
  const env = {
    SV_POLL_SOCKET: host,
    SV_POLL_DATABASE: database,
    SV_POLL_OWNER: owner,
    SV_POLL_USER: writer,
    ...overrides,
  };
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [command, ...args],
      { env, timeout: 20000 },
      (error, stdout, stderr) => {
        try {
          if (error) {
            assert.equal(error.code, 1);
            assert.equal(stdout, "");
            assert.equal(
              stderr,
              "Poll setup failed. Check the local socket, empty database, owner and writer.\n",
            );
          } else {
            assert.equal(stderr, "");
            assert.equal(stdout, "Provisioned the local Format 2 poll database.\n");
          }
          resolve(!error);
        } catch (failure) {
          reject(failure);
        }
      },
    );
  });
}

const admin = new Pool({ ...connection, user: "sv_owner", database });
const app = new Pool({ ...connection, user: writer, database });
try {
  await admin.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  const noSchema = async (): Promise<void> => {
    assert.equal(
      (await admin.query("SELECT FROM pg_namespace WHERE nspname='sv_format2'")).rowCount,
      0,
    );
  };
  for (const user of [
    owner,
    "sv_owner",
    "poll_elevated",
    "poll_indirect",
    "poll_disabled",
    "missing_role",
    "invalid-name",
  ]) {
    assert.equal(await setup({ SV_POLL_USER: user }), false);
    await noSchema();
  }
  assert.equal(await setup({ SV_POLL_OWNER: "sv_owner" }), false);
  assert.equal(await setup({ SV_POLL_OWNER: "" }), false);
  assert.equal(await setup({ SV_POLL_SOCKET: "localhost" }), false);
  assert.equal(await setup({ SV_POLL_DATABASE: "postgres", SV_POLL_OWNER: "sv_owner" }), false);
  assert.equal(await setup({}, ["unexpected"]), false);
  await noSchema();
  await admin.query("GRANT CREATE ON DATABASE poll_test TO poll_writer");
  assert.equal(await setup(), false);
  await admin.query("REVOKE CREATE ON DATABASE poll_test FROM poll_writer");
  await admin.query(
    "CREATE TABLE public.unrelated (n int); INSERT INTO public.unrelated VALUES (1)",
  );
  assert.equal(await setup(), false);
  assert.equal((await admin.query("SELECT FROM public.unrelated WHERE n=1")).rowCount, 1);
  await admin.query("DROP TABLE public.unrelated; CREATE SCHEMA unrelated");
  assert.equal(await setup(), false);
  await admin.query("DROP SCHEMA unrelated");
  await admin.query(
    "ALTER DEFAULT PRIVILEGES FOR ROLE poll_owner GRANT UPDATE ON TABLES TO poll_other",
  );
  assert.equal(await setup(), false);
  await admin.query(
    "ALTER DEFAULT PRIVILEGES FOR ROLE poll_owner REVOKE UPDATE ON TABLES FROM poll_other",
  );
  await noSchema();

  // Competing first installs have one winner. The complete grant and schema
  // are visible together. A later run cannot change the grantee or the data.
  const results = await Promise.all([setup(), setup()]);
  assert.equal(results.filter(Boolean).length, 1);
  await app.query("SELECT sv_format2.provision($1,$2,1,$3,$4)", [
    "a".repeat(64),
    "b".repeat(64),
    "c".repeat(64),
    Buffer.of(1),
  ]);
  assert.deepEqual((await app.query("SELECT custody FROM sv_format2.election")).rows, [
    { custody: "ordinary" },
  ]);
  // Only the eight-argument function may be granted. Older arities use its
  // default ordinary mode, never a separate legacy entry point.
  const grant = await app.query(`SELECT
    has_function_privilege('sv_format2.provision(text,text,integer,text,bytea,bigint,bigint,text)', 'EXECUTE') AS granted,
    to_regprocedure('sv_format2.provision(text,text,integer,text,bytea,bigint,bigint)') AS legacy`);
  assert.deepEqual(grant.rows, [{ granted: true, legacy: null }]);
  // The new operation is granted only to the tenant. Losing its grant
  // must fail login checks, even if another grant keeps the count at eight.
  const guarded = "sv_format2.freeze_guarded(text,text,integer,text,text)";
  const privilege = await app.query(
    `SELECT has_function_privilege($1,'EXECUTE') AS own,
            has_function_privilege('poll_other',$1,'EXECUTE') AS other`,
    [guarded],
  );
  assert.deepEqual(privilege.rows, [{ own: true, other: false }]);
  const client = await app.connect();
  try {
    await checkWriterGrants(client, writer);
    await admin.query(`REVOKE EXECUTE ON FUNCTION ${guarded} FROM poll_writer`);
    await assert.rejects(checkWriterGrants(client, writer), /invalid-poll-login/);
    await admin.query("GRANT EXECUTE ON FUNCTION sv_format2.writable TO poll_writer");
    await assert.rejects(checkWriterGrants(client, writer), /invalid-poll-login/);
    // Restoring all eight functions must still reject an extra ninth
    // function or permission to delegate guarded freeze to another login.
    await admin.query(`GRANT EXECUTE ON FUNCTION ${guarded} TO poll_writer`);
    await assert.rejects(checkWriterGrants(client, writer), /invalid-poll-login/);
    await admin.query("REVOKE EXECUTE ON FUNCTION sv_format2.writable FROM poll_writer");
    await checkWriterGrants(client, writer);
    await admin.query(`GRANT EXECUTE ON FUNCTION ${guarded} TO poll_writer WITH GRANT OPTION`);
    await assert.rejects(checkWriterGrants(client, writer), /invalid-poll-login/);
    await admin.query(`REVOKE GRANT OPTION FOR EXECUTE ON FUNCTION ${guarded} FROM poll_writer`);
    await checkWriterGrants(client, writer);
  } finally {
    client.release();
  }
  const id = "d".repeat(64);
  const scoped = (custody: string | null) =>
    app.query("SELECT sv_format2.provision($1,$2,2,$3,$4,NULL,NULL,$5)", [
      "a".repeat(64),
      "e".repeat(64),
      "f".repeat(64),
      Buffer.of(2),
      custody,
    ]);
  await assert.rejects(scoped(null), { code: "23502" });
  await assert.rejects(scoped(id.toUpperCase()), { code: "23514" });
  await scoped(id);
  // The two paths never substitute for each other. Supplying the ordinary
  // sentinel or a different journal ID cannot freeze even a manual poll.
  const manual = ["a".repeat(64), "b".repeat(64), 1, "c".repeat(64)];
  const bound = ["a".repeat(64), "e".repeat(64), 2, "f".repeat(64)];
  const freeze = "SELECT sv_format2.freeze_guarded($1,$2,$3,$4,$5)";
  await assert.rejects(app.query(freeze, [...manual, "ordinary"]), /custody-mismatch/);
  await assert.rejects(app.query(freeze, [...bound, "a".repeat(64)]), /custody-mismatch/);
  await assert.rejects(app.query(freeze, [...bound, null]), /custody-mismatch/);
  await assert.rejects(
    app.query("SELECT sv_format2.freeze($1,$2,$3,$4)", bound),
    /custody-unsupported/,
  );
  assert.equal((await app.query("SELECT FROM sv_format2.frozen")).rowCount, 0);
  await app.query(freeze, [...bound, id]);
  await assert.rejects(app.query(freeze, [...bound, id]), /recording-frozen/);
  await assert.rejects(
    app.query("SELECT sv_format2.save($1,$2,'freeze',$3,$4)", [
      ...bound.slice(0, 2),
      Buffer.of(1),
      Buffer.of(2),
    ]),
    /custody-unsupported/,
  );
  assert.equal((await app.query("SELECT FROM sv_format2.journal")).rowCount, 0);
  await assert.rejects(app.query("UPDATE sv_format2.election SET custody='ordinary'"), {
    code: "42501",
  });
  assert.equal(await setup(), false);
  assert.equal(await setup({ SV_POLL_USER: "poll_other" }), false);
  assert.deepEqual(
    (await app.query("SELECT custody FROM sv_format2.election ORDER BY code")).rows,
    [{ custody: "ordinary" }, { custody: id }],
  );
  assert.equal((await app.query("SELECT FROM sv_format2.history WHERE size=1")).rowCount, 1);
  await assert.rejects(app.query("DELETE FROM sv_format2.history"), { code: "42501" });
  const grants = await admin.query(`SELECT FROM pg_namespace
    WHERE nspname='sv_format2' AND nspowner='poll_owner'::regrole
      AND NOT has_schema_privilege('poll_other', oid, 'USAGE')
      AND NOT has_schema_privilege('poll_writer', oid, 'CREATE')`);
  assert.equal(grants.rowCount, 1);
} finally {
  await app.end();
  await admin.end();
}
console.log("Checked atomic owner-only provisioning and refusal to reuse a poll database.");
