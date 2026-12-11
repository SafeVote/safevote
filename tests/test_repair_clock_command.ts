// Lose the primary transaction after a real retained cutoff. Inspect the
// stopped copies from source, then run only the packaged repair modules.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { openPrefix, readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { pollFiles } from "../scripts/package-poll.ts";
import { scheduledElection } from "./recording-window.ts";

const pg = process.argv[2] ? await import("../deploy/postgres/transfer-fixture.ts") : undefined;
const writer = pg ? "sv_poll" : "supervisor";
const owner = pg?.connect("sv_owner");
const pool = pg?.connect(writer);
const env = pg
  ? { SV_POLL_SOCKET: pg.socket, SV_POLL_DATABASE: "postgres", SV_POLL_USER: writer }
  : {};
const { pins, history, reissue, replacement } = await scheduledElection();
const head = await verifyHead(pins, history);
const root = mkdtempSync(join(tmpdir(), "sv-clock #"));
const folder = join(root, "private");
const opening = join(root, "trusted opening");
const primary = join(folder, "test.sqlite");
const journal = join(folder, "reservation.sqlite");
const retained = join(folder, "prefix.sqlite");
const dir = pg ? "deploy/postgres" : "scripts/dev";
const entry = dir + "/repair-clock.ts";
const compare = resolve(dir, "compare-poll.ts");
const scope = [pins.definition, pins.election, opening];
const readArgs = [...scope, ...(pg ? [] : [primary]), retained];
const review = "--clock-review";
let now = 150;

async function install() {
  mkdirSync(folder, { mode: 0o700 });
  writeFileSync(opening, history);
  for (const source of [
    ...pollFiles(pg ? "postgres" : "sqlite").filter((name) => name.endsWith(".ts")),
    ".lake/build/bin/safevote",
  ]) {
    const target = join(root, source);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  if (pg && owner) {
    symlinkSync(resolve("deploy/node_modules"), join(root, "deploy/node_modules"), "dir");
    await pg.install(owner);
    await owner.query("CREATE ROLE sv_poll LOGIN");
    await (await import("../deploy/postgres/format2.ts")).grantFormat2(owner, writer, "guarded");
    await owner.query(`CREATE TABLE sv_format2.test_clock(seconds bigint NOT NULL);
      INSERT INTO sv_format2.test_clock VALUES(150);
      CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
        SET search_path=pg_catalog,pg_temp AS $$ SELECT seconds FROM sv_format2.test_clock $$`);
  }
}

async function setTime(seconds: number) {
  now = seconds;
  await owner?.query("UPDATE sv_format2.test_clock SET seconds=$1", [seconds]);
}

async function open(authority: SQLiteCustody, initial?: Buffer) {
  const binding = { writer, authority };
  if (pool)
    return (await import("../deploy/postgres/format2.ts")).openPostgresRecordingStore(
      pool,
      pins,
      initial,
      binding,
    );
  return openRecordingStore(primary, pins, initial, () => now, binding);
}

async function interrupt() {
  const authority = openSqliteCustody(journal, pins, { writer, head });
  const prefix = await openPrefix(retained, pins, history);
  const retain = prefix.retainClock?.bind(prefix);
  assert(retain);
  const store = withRetention(await open(authority, history), pins, {
    ...prefix,
    async retainClock(prior, next) {
      await retain(prior, next);
      if (prior === 150 && next === 200) throw Error("lost-primary-commit");
    },
  });
  try {
    const initial = authority.snapshot();
    await assert.rejects(store.freeze(head), /still-open/);
    await setTime(200);
    await assert.rejects(store.freeze(head), /lost-primary-commit/);
    await assert.rejects(store.state(), /stale-prefix/);
    assert.deepEqual(authority.snapshot(), initial);
    return authority.id;
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

function files() {
  return readdirSync(folder)
    .toSorted()
    .map((name) => [name, hash("sha256", readFileSync(join(folder, name)))]);
}

async function snapshot() {
  const rows = await owner?.query(
    ["election", "slots", "history", "journal", "frozen"]
      .map((table) => `SELECT '${table}', xmin::text, ctid::text FROM sv_format2.${table}`)
      .join(" UNION ALL ") + " ORDER BY 1,2,3",
  );
  return { files: files(), rows: rows?.rows };
}

function run(script: string, args: string[], status: number, stdout: string, stderr: string) {
  const reply = spawnSync(process.execPath, ["--no-warnings", script, ...args], {
    cwd: folder,
    env,
    timeout: 90000,
    encoding: "utf8",
    maxBuffer: 4096,
  });
  assert.ifError(reply.error);
  assert.equal(reply.status, status, reply.stderr);
  assert.equal(reply.stdout, stdout);
  assert.equal(reply.stderr, stderr);
}

function repair(args: string[], status: 0 | 1 | 2) {
  run(
    join(root, entry),
    args,
    status,
    status === 0 ? "Clock repair verified. Keep the poll stopped for review.\n" : "",
    status === 0
      ? ""
      : status === 2
        ? "Usage: node " +
          entry +
          " DEFINITION ELECTION OPENING PREFIX RESERVATION_ID HISTORY_SHA256 [--activation SIZE SHA256] PRIMARY_HIGH RETAINED_HIGH --confirm\nAmended review: replace PRIMARY_HIGH RETAINED_HIGH --confirm with --review.\n"
        : "Clock repair unconfirmed. Keep the poll stopped and preserve every original store.\n",
  );
}

async function inspectRetry(id: string) {
  // The wall clock has moved back into the signed interval. Neither a retry
  // nor a fresh process may reopen voting or freeze on the operator's behalf.
  const authority = openSqliteCustody(journal, pins);
  const prefix = await openPrefix(retained, pins);
  const store = withRetention(await open(authority), pins, prefix);
  try {
    assert.equal(authority.id, id);
    assert.deepEqual(await store.state(), { ...head, history, frozen: false });
    await assert.rejects(
      store.reissue(head, reissue, replacement.credential, async () => {
        assert.fail("unexpected witness request");
      }),
      /outside-window/,
    );
    assert.equal(authority.snapshot().serial, 0);
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

try {
  await install();
  const id = await interrupt();
  // Refusal controls must otherwise be eligible for repair.
  await setTime(210);
  const args = [...scope, retained, id, hash("sha256", history), "150", "200", "--confirm"];
  const before = await snapshot();
  const report = {
    history: "identical",
    clock: "retained-ahead",
    freeze: "equal",
    pending: false,
    stages: [],
    authority: "unknown",
  };
  const reviewed = { ...report, clockReview: { primaryHigh: 150, retainedHigh: 200 } };
  run(compare, readArgs, 0, JSON.stringify(report) + "\n", "");
  run(compare, [...readArgs, review], 0, JSON.stringify(reviewed) + "\n", "");
  const usage =
    "Usage: node " +
    dir +
    "/compare-poll.ts DEFINITION ELECTION OPENING " +
    (pg ? "" : "PRIMARY ") +
    "RETAINED [--clock-review | --reservation JOURNAL [--signer SIGNER] [--witness NOTE | --witness-history HISTORY]]\nRead-only comparison of stopped copies. Authority unknown. No restore.\n";
  for (const options of [
    [review, "--reservation", journal],
    ["--reservation", journal, review],
  ])
    run(compare, [...readArgs, ...options], 1, "", usage);
  assert.deepEqual(await snapshot(), before);

  repair(args.slice(0, -1), 2);
  repair([...args, "--confirm"], 2);
  for (const bad of ["0150", "-1", "1.5", "200", "201"]) repair(args.with(6, bad), 2);
  repair(args.with(7, "9007199254740992"), 2);
  const zero = "0".repeat(64);
  for (const field of [0, 1, 4, 5]) repair(args.with(field, zero), 1);
  repair(args.with(6, "149"), 1);
  repair(args.with(7, "201"), 1);
  const damaged = join(root, "not the opening");
  writeFileSync(damaged, history.subarray(0, -1));
  repair(args.with(2, damaged), 1);
  for (const name of [
    "close.sqlite-journal",
    "voting-signer.sqlite",
    "count-witness-checkpoint.sqlite-shm",
    `admission-${head.size}-signer.sqlite`,
    `admission-${head.size}-signer.sqlite-journal`,
    `admission-${head.size + 1}-signer.sqlite-wal`,
  ]) {
    const unresolved = join(folder, name);
    writeFileSync(unresolved, "interrupted", { flag: "wx" });
    repair(args, 1);
    unlinkSync(unresolved);
    assert.deepEqual(await snapshot(), before);
  }
  const marker = join(folder, "close.sqlite");
  writeFileSync(marker, "interrupted", { flag: "wx" });
  repair(args, 1);
  unlinkSync(marker);
  assert.deepEqual(await snapshot(), before);

  // The repair must make its own observation. A restored server clock below
  // the retained floor cannot be lifted by the supplied command arguments.
  if (pg) {
    await setTime(175);
    repair(args, 1);
    assert.deepEqual(await snapshot(), before);
    await setTime(210);
  }
  repair(args, 0);
  const saved = await readRetainedSnapshot(retained, pins, history);
  assert.deepEqual(saved.history, history);
  assert(saved.high !== null && saved.high >= 200);
  if (pg) assert.equal(saved.high, 210);
  const repaired = await snapshot();
  assert.deepEqual(
    repaired.files.filter(([file]) => file === "reservation.sqlite"),
    before.files.filter(([file]) => file === "reservation.sqlite"),
  );
  run(compare, readArgs, 0, JSON.stringify({ ...report, clock: "equal" }) + "\n", "");
  run(
    compare,
    [...readArgs, review],
    1,
    "",
    "Comparison failed. Check the pins, opening and stopped copies. Authority unknown.\n",
  );
  await setTime(215);
  repair(args, 0);
  assert.deepEqual(await snapshot(), repaired);
  await setTime(175);
  await inspectRetry(id);
  console.log(
    (pg ? "PostgreSQL" : "SQLite") +
      " packaged clock repair preserved the witnessed opening and cutoff across restart.",
  );
} finally {
  await pool?.end();
  await owner?.end();
  rmSync(root, { recursive: true, force: true });
}
