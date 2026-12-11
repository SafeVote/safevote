// Use only inside ./deploy/test-postgres.sh. The command under test creates
// neither the database nor its logins. Those belong to the cluster operator.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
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
  const ordinary = ["a".repeat(64), "b".repeat(64), "c".repeat(64), Buffer.of(1)];
  const createOrdinary = () => app.query("SELECT sv_format2.provision($1,$2,1,$3,$4)", ordinary);
  await assert.rejects(createOrdinary(), /custody-unsupported/);
  await assert.rejects(
    app.query("SELECT sv_format2.provision($1,$2,1,$3,$4,NULL,NULL,'ordinary')", ordinary),
    /custody-unsupported/,
  );
  assert.equal((await app.query("SELECT FROM sv_format2.election")).rowCount, 0);
  await assert.rejects(app.query("SELECT sv_format2.freeze($1,$2,1,$3)", ordinary.slice(0, 3)), {
    code: "42501",
  });
  await assert.rejects(
    app.query("SELECT sv_format2.save($1,$2,'freeze',$3,$3)", [
      ...ordinary.slice(0, 2),
      Buffer.of(1),
    ]),
    { code: "42501" },
  );
  // Only the eight-argument function may be granted. Older arities use its
  // default argument, which the supervised login cannot use.
  const grant = await app.query(`SELECT
    has_function_privilege('sv_format2.provision(text,text,integer,text,bytea,bigint,bigint,text)', 'EXECUTE') AS granted,
    to_regprocedure('sv_format2.provision(text,text,integer,text,bytea,bigint,bigint)') AS legacy`);
  assert.deepEqual(grant.rows, [{ granted: true, legacy: null }]);
  // Check signatures as well as the count. Swapping any guarded operation
  // for a private helper leaves eight grants but must still reject the login.
  const client = await app.connect();
  try {
    await checkWriterGrants(client, writer, "guarded");
    for (const guarded of [
      "sv_format2.freeze_guarded(text,text,integer,text,text)",
      "sv_format2.bind_guarded(text,text,integer,text,text,text,text)",
      "sv_format2.save_guarded(text,text,integer,text,text,text,text,bytea,bytea)",
    ]) {
      const privilege = await app.query(
        `SELECT has_function_privilege($1,'EXECUTE') AS own,
                has_function_privilege('poll_other',$1,'EXECUTE') AS other`,
        [guarded],
      );
      assert.deepEqual(privilege.rows, [{ own: true, other: false }]);
      await admin.query(`REVOKE EXECUTE ON FUNCTION ${guarded} FROM poll_writer`);
      await assert.rejects(checkWriterGrants(client, writer, "guarded"), /invalid-poll-login/);
      const helper = guarded.includes("freeze_guarded") ? "writable" : "guarded_head";
      await admin.query(`GRANT EXECUTE ON FUNCTION sv_format2.${helper} TO poll_writer`);
      await assert.rejects(checkWriterGrants(client, writer, "guarded"), /invalid-poll-login/);
      await admin.query(`GRANT EXECUTE ON FUNCTION ${guarded} TO poll_writer`);
      await assert.rejects(checkWriterGrants(client, writer, "guarded"), /invalid-poll-login/);
      await admin.query(`REVOKE EXECUTE ON FUNCTION sv_format2.${helper} FROM poll_writer`);
      await checkWriterGrants(client, writer, "guarded");
      await admin.query(`GRANT EXECUTE ON FUNCTION ${guarded} TO poll_writer WITH GRANT OPTION`);
      await assert.rejects(checkWriterGrants(client, writer, "guarded"), /invalid-poll-login/);
      await admin.query(`REVOKE GRANT OPTION FOR EXECUTE ON FUNCTION ${guarded} FROM poll_writer`);
      await checkWriterGrants(client, writer, "guarded");
    }
  } finally {
    client.release();
  }
  // Now give the test login both low-level capabilities to also exercise
  // the SQL row-level refusals when a direct adapter has broader grants.
  await admin.query("GRANT EXECUTE ON FUNCTION sv_format2.freeze, sv_format2.save TO poll_writer");
  await createOrdinary();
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
  const ledger = "a".repeat(64);
  const digest = createHash("sha256").update(Buffer.of(2)).digest("hex");
  const bind = "SELECT sv_format2.bind_guarded($1,$2,$3,$4,$5,$6,$7)";
  const key = [...bound, id, ledger];
  const save = "SELECT sv_format2.save_guarded($1,$2,$3,$4,$5,$6,$7,$8,$9)";
  const ack = Buffer.of(1);
  const first = ["freeze", Buffer.of(2), ack];
  const second = ["voting", Buffer.of(3), Buffer.of(4)];
  await assert.rejects(app.query(bind, [...key, digest]), /custody-mismatch/);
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
  // These synthetic bytes exercise the SQL contract in isolation.
  // SQL cannot authenticate a vote or the independent ledger's choice.
  await assert.rejects(app.query(save, [...key, ...first]), /custody-mismatch/);
  await assert.rejects(app.query("UPDATE sv_format2.frozen SET close_id=NULL"), { code: "42501" });
  await assert.rejects(admin.query("UPDATE sv_format2.frozen SET close_id=$1", [ledger]), {
    code: "23514",
  });
  for (const bad of [
    [...manual, "ordinary", ledger, digest],
    [...bound, null, ledger, digest],
    [...bound, ledger, ledger, digest],
    [...bound, id, null, digest],
    [...bound, id, ledger.toUpperCase(), digest],
    [...key, null],
    [...key, id],
    [...key.slice(0, 2), 1, ...key.slice(3), digest],
    [...key.slice(0, 3), id, id, ledger, digest],
  ])
    await assert.rejects(app.query(bind, bad), /custody-mismatch/);
  await app.query(bind, [...key, digest]);
  await app.query(bind, [...key, digest]);
  await assert.rejects(app.query(bind, [...bound, id, id, digest]), /custody-mismatch/);
  assert.deepEqual(
    (await app.query("SELECT close_id,history_digest FROM sv_format2.frozen")).rows,
    [{ close_id: ledger, history_digest: digest }],
  );
  // An older election row must not let ordinary save bypass a guarded
  // binding, even before the first entry has appeared in the journal.
  await admin.query("UPDATE sv_format2.election SET custody='ordinary' WHERE custody=$1", [id]);
  await assert.rejects(
    app.query("SELECT sv_format2.save($1,$2,$3,$4,$5)", [...bound.slice(0, 2), ...first]),
    /custody-mismatch/,
  );
  await assert.rejects(app.query(save, [...key, ...first]), /custody-mismatch/);
  assert.equal((await app.query("SELECT FROM sv_format2.journal")).rowCount, 0);
  await admin.query("UPDATE sv_format2.election SET custody=$1 WHERE code=$2", [id, bound[1]]);
  await admin.query(
    "REVOKE EXECUTE ON FUNCTION sv_format2.freeze, sv_format2.save FROM poll_writer",
  );
  for (const bad of [
    [...bound, ledger, ledger, ...first],
    [...bound, id, id, ...first],
    [...key, ...second],
    [...key, null, ack, ack],
    [...key, "freeze", null, ack],
    [...key, "freeze", ack, null],
    [...key, "freeze", Buffer.alloc(0), ack],
    [...key, "freeze", ack, Buffer.of(0)],
    [...key, "freeze", ack, Buffer.of(1, 0)],
  ])
    await assert.rejects(app.query(save, bad), /custody-mismatch/);
  // A same-head replacement must be checked against the bound digest.
  const replace = "UPDATE sv_format2.history SET history=$1 WHERE size=2";
  await admin.query(replace, [ack]);
  await assert.rejects(app.query(save, [...key, ...first]), /custody-mismatch/);
  await admin.query(replace, [Buffer.of(2)]);
  // Simulate a restored primary missing its cutoff or carrying a pending slot.
  await admin.query("UPDATE sv_format2.election SET opens=1,closes=2 WHERE custody=$1", [id]);
  await assert.rejects(app.query(save, [...key, ...first]), /custody-mismatch/);
  await admin.query("UPDATE sv_format2.election SET high=2 WHERE custody=$1", [id]);
  await admin.query(
    `INSERT INTO sv_format2.slots (tenant,definition,code,position,payload,credential)
     SELECT tenant,definition,code,size,'x','' FROM sv_format2.frozen`,
  );
  await assert.rejects(app.query(save, [...key, ...first]), /custody-mismatch/);
  await admin.query("DELETE FROM sv_format2.slots");
  await assert.rejects(
    app.query(
      "SELECT sv_format2.save_guarded($1,$2,$3,$4,$5,$6,'freeze',repeat('x',16778241)::bytea,$7)",
      [...key, ack],
    ),
    /custody-mismatch/,
  );
  await app.query(save, [...key, ...first]);
  await assert.rejects(app.query(bind, [...key, digest]), /custody-mismatch/);
  const third = ["canvass", Buffer.alloc(1049600, 5), Buffer.alloc(1114119, 6)];
  const fourth = ["close-witness", Buffer.alloc(1342, 7), Buffer.alloc(1048576, 8)];
  const refuse = async (...args: unknown[]) => {
    await assert.rejects(app.query(save, [...key, ...args]), /custody-mismatch/);
  };
  await refuse(...first);
  await refuse("tally", ack, ack);
  await refuse("canvass", ack, ack);
  await refuse("close-witness", ack, ack);
  for (const [stage, requestBytes, responseBytes, entry] of [
    ["voting", 1049600, 1114119, second],
    ["canvass", 1049600, 1114119, third],
    ["close-witness", 1342, 1048576, fourth],
  ] as const) {
    await refuse(stage, Buffer.alloc(0), ack);
    await refuse(stage, ack, Buffer.alloc(0));
    await refuse(stage, Buffer.alloc(requestBytes + 1), ack);
    await refuse(stage, ack, Buffer.alloc(responseBytes + 1));
    if (stage === "canvass") {
      await refuse("close-witness", ack, ack);
      // A restored journal with the right number of rows can still have
      // a gap, a substituted stage or a malformed earlier response.
      await admin.query("UPDATE sv_format2.journal SET stage='counts' WHERE stage='voting'");
      await refuse(stage, ack, ack);
      await admin.query("UPDATE sv_format2.journal SET stage='voting' WHERE stage='counts'");
      await admin.query(
        "UPDATE sv_format2.journal SET response=decode('00','hex') WHERE stage='freeze'",
      );
      await refuse(stage, ack, ack);
      await admin.query(
        "UPDATE sv_format2.journal SET response=decode('01','hex') WHERE stage='freeze'",
      );
    }
    await app.query(save, [...key, ...entry]);
    await refuse(stage, ack, ack);
  }
  await refuse("counts", ack, ack);
  await refuse("count-witness", ack, ack);
  assert.deepEqual(
    (await app.query("SELECT stage,request,response FROM sv_format2.journal ORDER BY stage")).rows,
    [third, fourth, first, second].map(([stage, request, response]) => ({
      stage,
      request,
      response,
    })),
  );
  // Construct the large aggregate packets in PostgreSQL. Each whole
  // batch occupies one journal slot regardless of the number of contests.
  const saveSized = (stage: string, request: number, response: number) =>
    app.query(
      "SELECT sv_format2.save_guarded($1,$2,$3,$4,$5,$6,$7,repeat('x',$8)::bytea,repeat('y',$9)::bytea)",
      [...key, stage, request, response],
    );
  for (const [stage, request, response] of [
    ["guardians", 16778240, 16777216],
    ["counts", 16778240, 16777216],
    ["count-witness", 1342, 1048576],
  ] as const) {
    await assert.rejects(saveSized(stage, 0, 1), /custody-mismatch/);
    await assert.rejects(saveSized(stage, 1, 0), /custody-mismatch/);
    await assert.rejects(saveSized(stage, request + 1, 1), /custody-mismatch/);
    await assert.rejects(saveSized(stage, 1, response + 1), /custody-mismatch/);
    if (stage === "counts") {
      await refuse("count-witness", ack, ack);
      await refuse("count", ack, ack);
    }
    if (stage === "count-witness") {
      // Reject a restored prefix with a missing predecessor even when it
      // has the expected number of earlier rows.
      await admin.query("UPDATE sv_format2.journal SET stage='other' WHERE stage='guardians'");
      await refuse(stage, ack, ack);
      await admin.query("UPDATE sv_format2.journal SET stage='guardians' WHERE stage='other'");
    }
    await saveSized(stage, request, response);
    await refuse(stage, ack, ack);
    assert.deepEqual(
      (
        await app.query(
          "SELECT octet_length(request) AS request,octet_length(response) AS response FROM sv_format2.journal WHERE stage=$1",
          [stage],
        )
      ).rows,
      [{ request, response }],
    );
  }
  await refuse("tally", ack, ack);
  assert.equal((await app.query("SELECT FROM sv_format2.journal")).rowCount, 7);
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
