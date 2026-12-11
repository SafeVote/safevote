// One signed close, with the same stopped-copy checks on both backends.
// The PostgreSQL variant is run only via deploy/test-postgres.sh.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { replaySqlitePoll } from "../remote/format2/sqlite-replay.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";

const pg = process.argv[2] ? await import("../deploy/postgres/transfer-fixture.ts") : undefined;
const writer = pg ? "sv_poll" : "supervisor";
const owner = pg?.connect("sv_owner");
const pool = pg?.connect(writer);
const { pins, history, operators } = await scheduledElection();
const head = await verifyHead(pins, history);
const dir = mkdtempSync(join(tmpdir(), "sv-replay #"));
const primary = join(dir, "test.sqlite");
const retained = join(dir, "prefix.sqlite");
const reservation = join(dir, "reservation.sqlite");
const ledger = join(dir, "close.sqlite");
const alternate = join(dir, "different-id");
const beforeAck = join(dir, "unacknowledged");
const beforeBinding = join(dir, "unbound");
const beforeFreeze = join(dir, "still-open");

async function complete() {
  if (pg && owner) {
    await pg.install(owner);
    await owner.query("CREATE ROLE sv_poll LOGIN");
    const { grantFormat2 } = await import("../deploy/postgres/format2.ts");
    await grantFormat2(owner, writer, "guarded");
    await owner.query(`CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT 200::bigint $$`);
  }
  const authority = openSqliteCustody(reservation, pins, { writer, head });
  const prefix = await openPrefix(retained, pins, history);
  const binding = { writer, authority };
  const raw = pool
    ? await (
        await import("../deploy/postgres/format2.ts")
      ).openPostgresRecordingStore(pool, pins, history, binding)
    : await openRecordingStore(primary, pins, history, () => 200, binding);
  const store = withRetention(raw, pins, prefix);
  try {
    copyFileSync(retained, beforeFreeze);
    await store.freeze(head);
    copyFileSync(reservation, beforeBinding);
    const saved = openSqliteCloseCustody(ledger, pins, authority, true);
    const other = openSqliteCloseCustody(alternate, pins, authority, true);
    try {
      assert(store.bindClose && store.prepareTally);
      await store.bindClose(head, saved);
      // Mirror every operation under another ledger ID. Even a complete
      // ledger with identical signed bytes is not the pinned authority.
      const result = await store.prepareTally(
        head,
        {
          ...saved,
          change(prior, action) {
            if (action.kind === "acknowledge" && action.stage === "count-witness") {
              // All seven primary commits are visible before the last ack.
              assert.equal(prior.serial, 20);
              copyFileSync(ledger, beforeAck);
            }
            other.change(prior, action);
            return saved.change(prior, action);
          },
        },
        "rehearsal",
        operators,
      );
      assert.notEqual(saved.id, other.id);
      assert.equal(saved.snapshot().serial, 21);
      assert.deepEqual(other.snapshot(), saved.snapshot());
      assert.equal(result.tally.subarray(0, 4).toString(), "SVT1");
      return result.tally;
    } finally {
      other.close();
      saved.close();
    }
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

// Detect writes even if the command restored the original content. On
// PostgreSQL a new row version has a different xmin or physical location.
async function snapshot() {
  const files = readdirSync(dir)
    .toSorted()
    .map((name) => {
      const path = join(dir, name);
      const { ino, mode, ctimeNs, mtimeNs } = lstatSync(path, { bigint: true });
      const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
      return { name, ino, mode, ctimeNs, mtimeNs, hash };
    });
  const rows =
    owner &&
    (
      await owner.query(
        ["election", "history", "frozen", "slots", "journal"]
          .map(
            (table) => `SELECT '${table}' AS source,xmin::text,ctid::text FROM sv_format2.${table}`,
          )
          .join(" UNION ALL ") + " ORDER BY 1,2,3",
      )
    ).rows;
  return { files, rows };
}

const command = join(
  import.meta.dirname,
  "..",
  pg ? "deploy/postgres" : "scripts/dev",
  "replay-poll.ts",
);
const env = pg
  ? { SV_POLL_SOCKET: pg.socket, SV_POLL_DATABASE: "postgres", SV_POLL_USER: writer }
  : {};
const failure =
  "Poll replay failed. Check both public pins, retained history, database access and output file.\n";
async function cli(expected?: Buffer, definition = pins.definition) {
  const before = await snapshot();
  const reply = spawnSync(
    process.execPath,
    ["--no-warnings", command, definition, pins.election, retained],
    {
      cwd: dir,
      env,
      timeout: 90000,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  assert.ifError(reply.error);
  assert.equal(reply.status, expected ? 0 : 1);
  assert.equal(reply.stderr.toString(), expected ? "" : failure);
  assert(reply.stdout.equals(expected ?? Buffer.alloc(0)));
  assert.deepEqual(await snapshot(), before);
}

async function substitute(file: string, replacement?: string) {
  renameSync(file, file + ".original");
  if (replacement) copyFileSync(replacement, file);
  try {
    if (replacement === beforeAck) {
      const before = await snapshot();
      const replay = pool
        ? (await import("../deploy/postgres/replay.ts")).replayGuardedPoll(
            pool,
            pins,
            retained,
            writer,
          )
        : replaySqlitePoll(pins, retained);
      await assert.rejects(replay, { message: "journal-incomplete" });
      assert.deepEqual(await snapshot(), before);
    }
    await cli();
  } finally {
    renameSync(file + ".original", file);
  }
}

function change(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    assert.equal(db.prepare(sql).run().changes, 1);
  } finally {
    db.close();
  }
}

try {
  const exact = await complete();
  await cli(exact);
  await cli(undefined, pins.election);
  await substitute(reservation);
  await substitute(ledger);
  await substitute(reservation, beforeBinding);
  await substitute(ledger, beforeAck);
  await substitute(ledger, alternate);
  await substitute(retained, beforeFreeze);
  const skew = join(dir, "skew");
  copyFileSync(retained, skew);
  change(skew, "UPDATE clock SET high=201");
  await substitute(retained, skew);
  writeFileSync(ledger + "-wal", "interrupted");
  await cli();
  rmSync(ledger + "-wal");
  const fenced = join(dir, "fenced");
  copyFileSync(reservation, fenced);
  const authority = openSqliteCustody(fenced, pins);
  try {
    authority.change(authority.snapshot(), { kind: "fence" });
  } finally {
    authority.close();
  }
  await substitute(reservation, fenced);

  // A fully acknowledged ledger cannot replace a missing primary row.
  const remove = "DELETE FROM journal WHERE stage='count-witness'";
  if (owner)
    assert.equal(
      (await owner.query("DELETE FROM sv_format2.journal WHERE stage='count-witness'")).rowCount,
      1,
    );
  else change(primary, remove);
  await cli();
  console.log(
    pg ? "PostgreSQL" : "SQLite",
    "replayed exact guarded tally and refused incomplete, stale, fenced and substituted copies without writes.",
  );
} finally {
  await pool?.end();
  await owner?.end();
  rmSync(dir, { recursive: true, force: true });
}
