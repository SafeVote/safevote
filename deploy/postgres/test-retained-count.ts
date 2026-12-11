// Disposable cluster only. Remove the original database after taking a
// physical copy. Only the fixture owner can prepare damaged candidate rows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../../remote/format2/count-signer-store.ts";
import { frozenCountCustody } from "../../remote/format2/frozen-count-custody.ts";
import type { CountSignerBinding } from "../../remote/format2/count-signer.ts";
import { openFrozenDecision } from "../../remote/format2/frozen-decision.ts";
import { transferFrozenCount } from "../../remote/format2/frozen-transfer.ts";
import { readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import { frozenSigner } from "../../remote/format2/frozen-signer.ts";
import { startTestCountSignerEndpoint } from "../../remote/format2/test-count-endpoint.ts";
import {
  prepareSignerRecorder,
  writeSignerConfig,
  writer,
} from "../../tests/count-signer-recorder.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import {
  checkFrozenReplacement,
  reconstructFrozenReplacement,
  type ReplacementReaders,
} from "./frozen-recovery.ts";
import { frozenPrimary } from "./transfer.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const destination = "sv_successor";
const dir = mkdtempSync(join(socket, "paused-"));
const path = (name: string) => join(dir, name);
const admin = connect("sv_owner");
function database(name: string, user: string) {
  return new Pool({ host: socket, port: 5432, database: name, user, ssl: false, maxUses: 1 });
}
const sourcePool = database("sv_original", writer);
const owner = database("sv_original", "sv_owner");
const restored = database("sv_restored", "sv_owner");

async function pause() {
  await admin.query("CREATE DATABASE sv_original");
  await install(owner, writer, destination);
  const { session, keyDigest, pins } = await prepareSignerRecorder(
    dir,
    (scope, opening, binding) => {
      assert(opening);
      writeFileSync(path("opening"), opening, { mode: 0o400, flag: "wx" });
      return openPostgresRecordingStore(sourcePool, scope, opening, binding);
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
    const scope = { binding, source: writer, destination };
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
    await loss(binding, identity, false);
    await loss(binding, identity, true);
  } finally {
    store.close();
    checkpoint.close();
  }
  await admin.query("CREATE DATABASE sv_restored TEMPLATE sv_original");
  await admin.query("DROP DATABASE sv_original");
  await restored.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_format2 FROM " + writer);
}

// Two independent test timelines from the same stopped fixture. The
// replacement is always the backup from before the attempted owner move.
async function loss(binding: CountSignerBinding, identity: string, committed: boolean) {
  const directory = mkdtempSync(join(dir, "loss-"));
  const local = (name: string) => join(directory, name);
  const stores = ["authority", "ledger", "signer", "checkpoint", "prefix"];
  for (const name of stores) copyFileSync(path(name), local(name));
  const old = database("sv_old", "sv_owner");
  const copy = database("sv_backup", "sv_owner");
  await admin.query("CREATE DATABASE sv_old TEMPLATE sv_original");
  await admin.query("CREATE DATABASE sv_backup TEMPLATE sv_old");
  async function site(name: string) {
    const result = await admin.query<{ oid: string }>(
      "SELECT oid::text FROM pg_database WHERE datname=$1",
      [name],
    );
    const row = result.rows[0];
    assert(row);
    return { database: name, oid: row.oid };
  }
  // Retain the actual four completed reservations before either move.
  // The final SVA1 and last witness alone cannot reproduce the earlier notes.
  async function reservations(db: Pool) {
    return (
      await db.query<{ position: number; payload: Buffer; credential: Buffer; note: Buffer }>(
        `SELECT position,payload,credential,note FROM sv_format2.slots
         WHERE tenant=$1 AND definition=$2 AND code=$3 ORDER BY position`,
        [writer, binding.pins.definition, binding.pins.election],
      )
    ).rows;
  }
  const archive = await reservations(old);
  assert.equal(archive.length, 4);
  const reservation = (position: number) => archive.find((row) => row.position === position);
  const primary = frozenPrimary(old, writer, destination, binding.pins);
  const original = await site("sv_old");
  const replacement = await site("sv_backup");
  const scope = {
    source: writer,
    destination,
    binding,
    original,
    replacement,
    primaryIdentity: (await primary.read()).identity,
    signerIdentity: identity,
  };
  const decision = openFrozenDecision(local("decision"), true);
  const checkpoint = openCountSignerCheckpoint(local("checkpoint"));
  const store = openCountSignerStore(local("signer"), checkpoint, binding);
  const { pins, head, historyDigest, reservationId, closeId } = binding;
  const custody = frozenCountCustody(
    local("authority"),
    local("ledger"),
    { pins, head, historyDigest, reservationId, id: closeId },
    writer,
    destination,
  );
  try {
    const readers = {
      custody,
      decision,
      signer: frozenSigner(store, identity),
      retained: () => readRetainedSnapshot(local("prefix"), pins),
      isolated: (id: string, oid: string, user: string) =>
        id === scope.primaryIdentity &&
        oid === original.oid &&
        [writer, destination].includes(user),
    };
    await assert.rejects(
      transferFrozenCount(scope, {
        ...readers,
        primary: {
          read: () => primary.read(),
          async move(expected, verify) {
            if (committed) await primary.move(expected, verify);
            throw Error("lost-move-reply");
          },
        },
      }),
      { message: "lost-move-reply" },
    );
    assert.equal((await primary.read()).writer, committed ? destination : writer);
    assert(decision.read());
    const inventory = () => [...stores, "decision"].map((name) => readFileSync(local(name)));
    const saved = inventory();
    const before = await versions(copy);
    const review = (overrides: Partial<ReplacementReaders> = {}) =>
      checkFrozenReplacement(copy, scope, { ...readers, ...overrides });
    const refused = { message: "custody-mismatch" };
    await admin.query("REVOKE CONNECT ON DATABASE sv_backup FROM PUBLIC");
    await assert.rejects(review(), refused); // Even a positive attestation cannot mask an open original.
    const session = database("sv_old", destination);
    const live = await session.connect();
    try {
      await admin.query("ALTER DATABASE sv_old ALLOW_CONNECTIONS false");
      await assert.rejects(review(), refused); // A previously connected B survives the catalog change.
    } finally {
      live.release();
      await session.end();
    }
    for (const writerName of [writer, destination]) {
      const blocked = database("sv_old", writerName);
      try {
        await assert.rejects(blocked.connect(), { code: "55000" });
      } finally {
        await blocked.end();
      }
    }
    await assert.rejects(review({ isolated: (_id, _oid, user) => user === writer }), refused);
    await assert.rejects(review({ decision: { read: () => null } }), refused);
    await assert.rejects(review({ decision: { read: () => "0".repeat(64) } }), refused);
    await assert.rejects(
      checkFrozenReplacement(copy, { ...scope, replacement: original }, readers),
      refused,
    );
    const result = await review();
    assert.equal(result.authority, "unknown");
    assert.match(result.proposal, /^[0-9a-f]{64}$/);
    assert.notEqual(result.proposal, decision.read());
    assert.deepEqual(await versions(copy), before);
    const rebuild = (overrides: Partial<ReplacementReaders> = {}, get = reservation) =>
      reconstructFrozenReplacement(copy, scope, { ...readers, ...overrides }, get);

    // A complete primary cannot excuse a conflicting archived reservation.
    await assert.rejects(
      rebuild({}, (position) => {
        const row = reservation(position);
        return row?.position === 8 ? { ...row, note: Buffer.of(0) } : row;
      }),
      refused,
    );
    assert.deepEqual(await versions(copy), before);

    // A conflicting earlier signed row blocks the entire repair, including
    // the missing slots and later rows that would otherwise be recoverable.
    assert.equal((await copy.query("DELETE FROM sv_format2.slots")).rowCount, 4);
    assert.equal(
      (await copy.query("DELETE FROM sv_format2.journal WHERE stage <> 'voting'")).rowCount,
      4,
    );
    await copy.query(
      "UPDATE sv_format2.journal SET response=set_byte(response,0,get_byte(response,0)#1)",
    );
    const altered = await versions(copy);
    await assert.rejects(review(), refused);
    await assert.rejects(rebuild(), refused);
    assert.deepEqual(await versions(copy), altered);

    // Discard the deliberately damaged row only in the disposable fixture.
    // Production recovery never chooses between clashing replies.
    assert.equal((await copy.query("DELETE FROM sv_format2.journal")).rowCount, 1);
    const empty = await versions(copy);
    await assert.rejects(
      rebuild({}, (position) => (position === 8 ? undefined : reservation(position))),
      refused,
    );
    await assert.rejects(rebuild({ isolated: () => false }), refused);
    const uncertain = readers.signer.snapshot();
    const slot = uncertain.state.slots[0];
    assert(slot);
    slot.pair = null;
    await assert.rejects(rebuild({ signer: { snapshot: () => uncertain } }), refused);
    // A different earlier contest row fails against the signer’s own copy,
    // even when every reservation and every closed stage can be restored.
    const different = custody.snapshot(scope);
    const pair = different.ledger.countPrefix[0];
    assert(pair);
    pair.writeUInt8(pair.readUInt8(pair.length - 1) ^ 1, pair.length - 1);
    await assert.rejects(rebuild({ custody: { snapshot: () => different } }), {
      message: "count-signer-mismatch",
    });
    assert.deepEqual(await versions(copy), empty);

    // Neither the uncommitted nor committed original move changes the
    // reconstruction. Only complete stages go back into the primary.
    assert.deepEqual(await rebuild(), result);
    assert.deepEqual(await reservations(copy), archive);
    const ledger = custody.snapshot(scope).ledger;
    const journal = await copy.query<{
      stage: keyof typeof ledger;
      request: Buffer;
      response: Buffer;
    }>("SELECT stage,request,response FROM sv_format2.journal");
    assert.equal(journal.rows.length, 5);
    for (const row of journal.rows)
      assert.deepEqual(ledger[row.stage], {
        request: row.request,
        response: row.response,
        acknowledged: true,
      });
    assert.equal(ledger.countPrefix.length, 1);
    assert.equal(readers.signer.snapshot().state.gate, "fenced");
    for (const role of [writer, destination]) {
      const blocked = database("sv_backup", role);
      try {
        await assert.rejects(blocked.connect(), { code: "42501" });
      } finally {
        await blocked.end();
      }
    }
    assert.deepEqual(inventory(), saved);
  } finally {
    store.close();
    checkpoint.close();
    decision.close();
    await Promise.all([old.end(), copy.end()]);
    await admin.query("DROP DATABASE sv_backup");
    await admin.query("DROP DATABASE sv_old");
  }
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
    "Rebuilt four reservations and five close stages with both writers stopped after each lost move reply. Checked a read-only clone without the original.",
  );
} finally {
  await Promise.all([admin.end(), sourcePool.end(), owner.end(), restored.end()]);
}
