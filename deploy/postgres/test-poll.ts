// Only through deploy/test-postgres.sh. The poll runs in its own restricted
// source tree. After all its processes exit, reopen as the ordinary login.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { openPostgresRecordingStore } from "./format2.ts";
import { replayPoll } from "./replay.ts";

const socket = process.argv[2] ?? "";
const flags = process.argv.slice(3);
assert.deepEqual(flags, flags.length ? ["--container"] : []);
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
assert(lstatSync(socket).isDirectory());
const login = "sv_poll";
const database = "sv_poll_db";
const pool = (user: string, db = database) =>
  new Pool({ host: socket, port: 5432, user, database: db, ssl: false });
const admin = pool("sv_owner", "postgres");
try {
  await admin.query("CREATE ROLE sv_poll LOGIN");
  await admin.query("CREATE ROLE sv_poll_owner LOGIN");
  await admin.query("CREATE DATABASE sv_poll_db OWNER sv_poll_owner");
} finally {
  await admin.end();
}
// Older PostgreSQL versions let every role create objects in public by default.
const bootstrap = pool("sv_owner");
try {
  await bootstrap.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
} finally {
  await bootstrap.end();
}

// Do not forward a developer's database configuration or file locations.
// The poll receives only its ordinary login, never the provisioning role.
const env = {
  PATH: process.env["PATH"],
  HOME: process.env["HOME"],
  CHROMIUM: process.env["CHROMIUM"],
  PLAYWRIGHT_CORE: process.env["PLAYWRIGHT_CORE"],
  PLAYWRIGHT_BROWSERS_PATH: process.env["PLAYWRIGHT_BROWSERS_PATH"],
  TMPDIR: socket,
  SV_POLL_SOCKET: socket,
  SV_POLL_DATABASE: database,
  SV_POLL_USER: login,
};
const provision = spawnSync(process.execPath, ["deploy/postgres/provision-poll.ts"], {
  stdio: "inherit",
  env: { ...env, SV_POLL_OWNER: "sv_poll_owner" },
});
if (provision.error) throw provision.error;
assert.equal(provision.status, 0, "PostgreSQL provisioning failed");

const poll = spawnSync(process.execPath, ["tests/test_poll.ts", "--postgres", ...flags], {
  stdio: "inherit",
  env,
});
if (poll.error) throw poll.error;
assert.equal(poll.status, 0, "PostgreSQL poll failed");
const download = readFileSync(join(socket, "browser-record.svt"));
const pinsText = readFileSync(join(socket, "browser-pins.txt"), "utf8");
const [, definition, election] = /^([a-f0-9]{64})\n([a-f0-9]{64})\n$/.exec(pinsText) ?? [];
assert(definition && election);
const pins = { definition, election };

function disabled(): never {
  throw Error("post-shutdown replay requested a signer");
}
const writer = pool(login);
try {
  const schemas = await writer.query(
    "SELECT nspname FROM pg_namespace WHERE left(nspname, 3) = 'sv_'",
  );
  assert.deepEqual(schemas.rows, [{ nspname: "sv_format2" }]);
  const elections = await writer.query<{ definition: string; election: string }>(
    "SELECT definition,code AS election FROM sv_format2.election WHERE tenant=session_user",
  );
  assert.equal(elections.rowCount, 1);
  assert.deepEqual(elections.rows, [pins]);
  const history = await writer.query<{ size: number }>(
    "SELECT size FROM sv_format2.history ORDER BY size",
  );
  assert.deepEqual(
    history.rows.map((row) => row.size),
    [7, 8, 9, 10, 11],
  );
  const slots = await writer.query(
    "SELECT position, octet_length(credential)>0 AS reissue, note IS NOT NULL AS witnessed FROM sv_format2.slots ORDER BY position",
  );
  assert.deepEqual(
    slots.rows,
    [7, 8, 9, 10].map((position) => ({ position, reissue: position === 8, witnessed: true })),
  );
  const store = await openPostgresRecordingStore(writer, pins);
  let retained: Buffer;
  try {
    const head = await store.head();
    assert.equal(head.size, 11);
    retained = head.history;
    const frozen = await writer.query("SELECT size,root FROM sv_format2.frozen");
    assert.deepEqual(frozen.rows, [{ size: head.size, root: head.root }]);
    const replay = await store.finalize(
      head,
      { voting: disabled, canvass: disabled, count: disabled, witness: disabled },
      "rehearsal",
    );
    assert(
      replay.tally.equals(download),
      "journal replay differs from the verified dashboard download",
    );
  } finally {
    store.close();
  }
  // Simulate storage damage only in the disposable cluster, once all
  // legitimate readers have finished. The ordinary login cannot write rows.
  const fixture = pool("sv_poll_owner");
  try {
    const damaged = await fixture.query(
      "UPDATE sv_format2.journal SET response=decode('00','hex') WHERE stage='freeze'",
    );
    assert.equal(damaged.rowCount, 1);
    await assert.rejects(replayPoll(writer, pins, retained), /journal-corrupt/);
    await fixture.query("UPDATE sv_format2.journal SET request=response WHERE stage='freeze'");
    await assert.rejects(replayPoll(writer, pins, retained), /journal-conflict/);
    await fixture.query("DELETE FROM sv_format2.journal WHERE stage='freeze'");
    await assert.rejects(replayPoll(writer, pins, retained), /journal-incomplete/);
    // A valid earlier checkpoint is still the wrong frozen head.
    await fixture.query(
      "UPDATE sv_format2.frozen SET size=10,root=(SELECT root FROM sv_format2.history WHERE size=10)",
    );
    await assert.rejects(replayPoll(writer, pins, retained), /not-frozen/);
  } finally {
    await fixture.end();
  }
  console.log(
    "PostgreSQL retained all four witnessed changes and the frozen head. Replay without signers reproduced the downloaded tally byte for byte.",
  );
} finally {
  await writer.end();
}
