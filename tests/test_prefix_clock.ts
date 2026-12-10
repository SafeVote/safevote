// Compare the retained admission clock directly, without the primary writer.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix, readFrozenPrefix, readPrefix } from "../remote/format2/prefix.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { scheduledElection } from "./recording-window.ts";

function edit(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA ignore_check_constraints=ON; " + sql);
  } finally {
    db.close();
  }
}

async function manual(path: string) {
  const { pin, election, valid } = amendedFixture();
  const pins = { definition: pin, election };
  const store = await openPrefix(path, pins, valid);
  try {
    assert.equal(typeof store.retainClock, "undefined");
    await store.freeze(await store.read());
  } finally {
    store.close();
  }
  const reopened = await openPrefix(path, pins);
  try {
    assert.equal(typeof reopened.retainClock, "undefined");
    assert.deepEqual((await readFrozenPrefix(path, pins)).history, valid);
  } finally {
    reopened.close();
  }
}

async function scheduled(dir: string) {
  const { pins, history } = await scheduledElection();
  const path = join(dir, "scheduled.sqlite");
  const first = await openPrefix(path, pins, history);
  const second = await openPrefix(path, pins);
  try {
    assert(typeof first.retainClock === "function" && typeof second.retainClock === "function");
    await first.retainClock(0, 0);
    const results = await Promise.allSettled([
      first.retainClock(0, 100),
      second.retainClock(0, 101),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    for (const result of results) {
      if (result.status === "rejected") {
        assert(result.reason instanceof Error);
        assert.equal(result.reason.message, "stale-prefix");
      }
    }
    const winner = results[0].status === "fulfilled" ? 100 : 101;
    // A stale writer cannot claim success even if it requests the saved value.
    await assert.rejects(second.retainClock(0, winner), /stale-prefix/);
    await assert.rejects(first.retainClock(0, 200), /stale-prefix/);
    await assert.rejects(second.retainClock(199, 200), /stale-prefix/);
    await second.retainClock(winner, 199);
    for (const next of [-1, 198, 199.5, NaN, Infinity, 2 ** 53])
      await assert.rejects(first.retainClock(199, next), /stale-prefix/);
    // A busy database must not acknowledge the update or cache it as saved.
    const blocker = new DatabaseSync(path);
    try {
      blocker.exec("BEGIN IMMEDIATE");
      await assert.rejects(first.retainClock(199, 200), { errcode: 5 }); // SQLITE_BUSY
    } finally {
      blocker.close();
    }
    await second.retainClock(199, 199);
    await first.retainClock(199, 200);
    await second.retainClock(200, 200);
    assert.deepEqual((await second.read()).history, history);
  } finally {
    first.close();
    second.close();
  }

  // A schedule comes from signed bytes. Removing both the table and its
  // presence flag must not turn a scheduled election into a manual one.
  for (const sql of [
    "DELETE FROM clock",
    "DROP TABLE clock",
    "PRAGMA user_version=1",
    "DROP TABLE clock; PRAGMA user_version=1",
    "UPDATE clock SET definition=code",
    "UPDATE clock SET code=definition",
    "UPDATE clock SET high=-1",
    "UPDATE clock SET high=9007199254740992",
    "INSERT INTO clock SELECT 2,definition,code,high FROM clock",
  ]) {
    const copy = join(dir, "damaged.sqlite");
    copyFileSync(path, copy);
    edit(copy, sql);
    await assert.rejects(openPrefix(copy, pins), /invalid-prefix/, sql);
  }

  const reopened = await openPrefix(path, pins);
  try {
    assert(typeof reopened.retainClock === "function");
    await assert.rejects(reopened.retainClock(199, 200), /stale-prefix/);
    await reopened.retainClock(200, 200);
    const head = await reopened.read();
    await reopened.freeze(head);
    await reopened.retainClock(200, Number.MAX_SAFE_INTEGER);
    assert.deepEqual(await readFrozenPrefix(path, pins), head);
    edit(path, "UPDATE clock SET high=199");
    await assert.rejects(reopened.read(), /invalid-prefix/);
    await assert.rejects(reopened.retainClock(199, 200), /invalid-prefix/);
    edit(path, "DELETE FROM clock");
    await assert.rejects(readPrefix(path, pins), /invalid-prefix/);
    await assert.rejects(readFrozenPrefix(path, pins), /invalid-prefix/);
  } finally {
    reopened.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-prefix-clock-"));
try {
  await manual(join(dir, "manual.sqlite"));
  await scheduled(dir);
  console.log("Retained clock checked competing writers, restart, freeze and damaged storage.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
