// Disposable cluster only. Remove the original database after taking a
// physical copy. Only the fixture owner can prepare damaged candidate rows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../../remote/format2/count-signer-store.ts";
import { frozenCountCustody } from "../../remote/format2/frozen-count-custody.ts";
import { frozenSigner } from "../../remote/format2/frozen-signer.ts";
import { startTestCountSignerEndpoint } from "../../remote/format2/test-count-endpoint.ts";
import {
  prepareSignerRecorder,
  writeSignerConfig,
  writer,
} from "../../tests/count-signer-recorder.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const dir = mkdtempSync(join(socket, "paused-"));
const path = (name: string) => join(dir, name);
const admin = connect("sv_owner");
function database(name: string, user: string) {
  return new Pool({ host: socket, port: 5432, database: name, user, ssl: false, maxUses: 1 });
}
const original = database("sv_original", writer);
const owner = database("sv_original", "sv_owner");
const restored = database("sv_restored", "sv_owner");

async function pause() {
  await admin.query("CREATE DATABASE sv_original");
  await install(owner, writer);
  const { session, keyDigest, pins } = await prepareSignerRecorder(
    dir,
    (scope, opening, binding) => {
      assert(opening);
      writeFileSync(path("opening"), opening, { mode: 0o400, flag: "wx" });
      return openPostgresRecordingStore(original, scope, opening, binding);
    },
    "rehearsal",
    "districts",
  );
  const recorder = await session(true);
  const { binding } = recorder;
  const { head, historyDigest, reservationId, closeId } = binding;
  const checkpoint = openCountSignerCheckpoint(path("checkpoint"), true);
  const store = openCountSignerStore(path("signer"), checkpoint, binding, writer);
  try {
    const identity = checkpoint.snapshot()?.identity;
    assert(identity);
    const endpoint = startTestCountSignerEndpoint(writeSignerConfig(dir, binding), keyDigest);
    try {
      await assert.rejects(
        recorder.tally({
          ...endpoint.client,
          async observe(update) {
            await endpoint.client.observe(update);
            if (update.pairs.length === 1) throw Error("paused");
          },
        }),
        { message: "paused" },
      );
      assert.equal(recorder.ballots.length, 3);
    } finally {
      await endpoint.close();
      recorder.close();
    }
    const signer = frozenSigner(store, identity);
    signer.acknowledgeFence(signer.fence(signer.snapshot()));
    const scope = { binding, source: writer, destination: "sv_unused" };
    const custody = frozenCountCustody(
      path("authority"),
      path("ledger"),
      { pins, head, historyDigest, reservationId, id: closeId },
      writer,
      scope.destination,
    );
    custody.change(custody.snapshot(scope), "fence", () => {}, scope);
    writeFileSync(
      path("scope"),
      [
        pins.definition,
        pins.election,
        head.size,
        head.root,
        historyDigest,
        reservationId,
        closeId,
        keyDigest,
        writer,
        identity,
        "",
      ].join("\n"),
      { mode: 0o400, flag: "wx" },
    );
  } finally {
    store.close();
    checkpoint.close();
  }
  await admin.query("CREATE DATABASE sv_restored TEMPLATE sv_original");
  await admin.query("DROP DATABASE sv_original");
  await restored.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_format2 FROM " + writer);
}

const files = ["scope", "opening", "prefix", "authority", "ledger", "signer", "checkpoint"].map(
  path,
);
function check(success: boolean, user = writer, databaseName = "sv_restored") {
  const result = spawnSync(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", "deploy/postgres/check-retained-count.ts", ...files],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        SV_POLL_SOCKET: socket,
        SV_POLL_DATABASE: databaseName,
        SV_POLL_USER: user,
      },
    },
  );
  assert.equal(result.status, success ? 0 : 1, result.stderr);
  assert.equal(
    result.stdout,
    success ? '{"confirmed":1,"total":2,"authority":"unknown","candidate":"matched"}\n' : "",
  );
  assert.equal(
    result.stderr,
    success
      ? ""
      : "Retained count could not be confirmed. Keep the count paused. Authority unknown.\n",
  );
}
async function versions(pool: Pool = restored) {
  // Each tuple identity and last modifying transaction must be unchanged.
  const tables = ["history", "slots", "election", "frozen", "journal"];
  return Promise.all(
    tables.map(
      async (table) =>
        (
          await pool.query<{ ctid: string; xmin: string }>(
            "SELECT ctid,xmin FROM sv_format2." + table + " ORDER BY ctid",
          )
        ).rows,
    ),
  );
}
try {
  await pause();
  const before = files.map((file) => readFileSync(file));
  const initial = await versions();
  assert.deepEqual(
    initial.map((rows) => rows.length),
    [5, 4, 1, 1, 5],
  );
  check(true);
  check(false, "sv_owner");
  check(false, writer, "sv_original");
  // Even the correct tenant is ineligible if its grants have been widened.
  await admin.query("GRANT CREATE ON DATABASE sv_restored TO " + writer);
  check(false);
  await admin.query("REVOKE CREATE ON DATABASE sv_restored FROM " + writer);
  assert.deepEqual(await versions(), initial);
  for (const mutate of [
    "UPDATE sv_format2.history SET history='\\x00' WHERE size=8",
    "UPDATE sv_format2.slots SET credential='\\x00' WHERE position=8",
    "UPDATE sv_format2.slots SET note=NULL WHERE position=10",
    "UPDATE sv_format2.journal SET response='\\x00' WHERE stage='guardians'",
    "UPDATE sv_format2.frozen SET close_id=repeat('0',64)",
  ]) {
    await admin.query("CREATE DATABASE sv_damaged TEMPLATE sv_restored");
    const damaged = database("sv_damaged", "sv_owner");
    try {
      assert.equal((await damaged.query(mutate)).rowCount, 1);
      const altered = await versions(damaged);
      check(false, writer, "sv_damaged");
      assert.deepEqual(await versions(damaged), altered);
    } finally {
      await damaged.end();
      await admin.query("DROP DATABASE sv_damaged");
    }
  }
  assert.deepEqual(
    files.map((file) => readFileSync(file)),
    before,
  );
  console.log(
    "Compared four admissions and one retained count on a read-only PostgreSQL clone without the original.",
  );
} finally {
  await Promise.all([admin.end(), original.end(), owner.end(), restored.end()]);
}
