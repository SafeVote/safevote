// Supervisor-side SQLite replay, concurrent compare-and-append and crash recovery.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRepairJournal, openRepairJournal } from "../remote/format2/repair-journal.ts";

const zero = "0".repeat(64);
const first = ' {"event":"freeze"}\n';
const firstHead = "2173844ce2f0daeebe659e7c9f2e931c363fa2cb10a11882b0e9a774d235c145";

function writeSql(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

async function race(path: string, expected: string) {
  const children = [0, 1].map((i) =>
    fork(import.meta.filename, ["worker", path, expected, JSON.stringify({ i })]),
  );
  try {
    await Promise.all(children.map((child) => once(child, "message")));
    const replies = Promise.all(children.map((child) => once(child, "message")));
    for (const child of children) child.send("append");
    const outcomes = (await replies).map(([result]: unknown[]) => result);
    assert.equal(outcomes.filter((r) => r === "repair-head-mismatch").length, 1);
    const won = outcomes.find((r) => typeof r === "string" && /^[0-9a-f]{64}$/.test(r));
    assert(typeof won === "string");
    return won;
  } finally {
    for (const child of children) child.kill();
  }
}

function worker(path: string, expected: string, data: string) {
  const writer = openRepairJournal(path, expected);
  process.once("message", () => {
    let reply: string;
    try {
      reply = writer.append(expected, data);
    } catch (error) {
      assert(error instanceof Error);
      reply = error.message;
    } finally {
      writer.close();
    }
    process.send?.(reply);
    process.disconnect();
  });
  process.send?.("ready");
}

async function test(dir: string) {
  const path = join(dir, "journal.sqlite");
  assert.throws(() => openRepairJournal(path, zero));
  assert(!existsSync(path));
  const store = createRepairJournal(path);
  let winner: string;
  try {
    assert.equal(store.head(), zero);
    assert.deepEqual(store.entries(), []);
    assert.throws(() => createRepairJournal(path), /EEXIST/);
    assert.equal(store.append(zero, first), firstHead);
    assert.deepEqual(store.entries(), [first]);
    for (const bad of ["", "{", '"\ud800"', JSON.stringify("é".repeat(524288))]) {
      assert.throws(() => store.append(firstHead, bad), /invalid-repair-entry/);
    }
    for (const bad of [firstHead.toUpperCase(), firstHead + "\n"]) {
      assert.throws(() => store.append(bad, "true"), /invalid-repair-head/);
    }
    assert.throws(() => store.append(zero, "null"), /repair-head-mismatch/);
    assert.equal(store.head(), firstHead);
    winner = await race(path, firstHead);
    assert.throws(() => store.append(firstHead, first), /repair-head-mismatch/);
    assert.equal(store.head(), winner);
    const values = store.entries();
    assert.equal(values.length, 2);
    assert.equal(values[0], first);
    assert(values[1] === '{"i":0}' || values[1] === '{"i":1}');
  } finally {
    store.close();
  }

  const child = fork(import.meta.filename, ["interrupt", path]);
  try {
    await once(child, "message");
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  } finally {
    child.kill();
  }
  const restored = openRepairJournal(path, winner);
  try {
    assert.equal(restored.head(), winner);
    assert.equal(restored.entries().length, 2);
    assert.throws(() => openRepairJournal(path, firstHead), /repair-head-mismatch/);
    // A valid older prefix has no remaining hash error. Both an independently
    // held pin and a running handle's remembered head expose the lost tail.
    const truncated = join(dir, "truncated.sqlite");
    copyFileSync(path, truncated);
    writeSql(truncated, "DELETE FROM repair_journal WHERE seq=2");
    assert.throws(() => openRepairJournal(truncated, winner), /repair-head-mismatch/);
    const older = openRepairJournal(truncated, firstHead);
    assert.deepEqual(older.entries(), [first]);
    older.close();
    const altered = join(dir, "altered.sqlite");
    for (const mutation of [
      "UPDATE repair_journal SET payload=CAST('1' AS BLOB) WHERE seq=1",
      "UPDATE repair_journal SET digest=lower(hex(zeroblob(32))) WHERE seq=1",
      "DELETE FROM repair_journal WHERE seq=1",
    ]) {
      copyFileSync(path, altered);
      writeSql(altered, mutation);
      assert.throws(() => openRepairJournal(altered, winner), /invalid-repair-journal/);
    }
    writeSql(path, "DELETE FROM repair_journal WHERE seq=2");
    assert.throws(() => restored.head(), /repair-head-mismatch/);
    assert.throws(() => restored.entries(), /repair-head-mismatch/);
    assert.throws(() => restored.append(firstHead, "true"), /repair-head-mismatch/);
  } finally {
    restored.close();
  }
}

if (process.argv[2] === "worker") {
  const [, , , path, expected, data] = process.argv;
  assert(path && expected && data);
  worker(path, expected, data);
} else if (process.argv[2] === "interrupt") {
  const path = process.argv[3];
  assert(path);
  const db = new DatabaseSync(path);
  db.exec("BEGIN IMMEDIATE; DELETE FROM repair_journal");
  process.on("message", () => assert.fail("unexpected continuation"));
  process.send?.("uncommitted");
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-repair-journal-"));
  try {
    await test(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    "Repair journal preserved the pinned chain across concurrent appends and interrupted writes.",
  );
}
