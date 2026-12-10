// Both SQLite connections use the native verifier. Even the losing branch of
// the race has a valid witnessed checkpoint and a fully signed ballot.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { viewFixture } from "./recorded-fixture.ts";
import { printNote, readNote, treeHash } from "./reference/log.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-prefix-"));
const { pin, election, prefixes, valid, stale, view } = amendedFixture();
const pins = { definition: pin, election };
const opening = item(prefixes, 0);
const middle = item(prefixes, 4);
const head = (size: number) => ({
  size,
  root: Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex"),
});
const path = join(dir, "prefix.sqlite");
function edit(file: string, sql: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

async function storage() {
  await assert.rejects(openPrefix(path, pins), /ENOENT/);
  await assert.rejects(openPrefix(path, pins, stale), /ballot\.state/);
  assert(!existsSync(path));
  const mutable = Buffer.from(opening);
  const supplied = { ...pins };
  const creating = openPrefix(path, supplied, mutable);
  mutable.fill(0);
  supplied.definition = election;
  const store = await creating;
  try {
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o077, 0);
    await assert.rejects(openPrefix(path, pins, opening), /EEXIST/);
    assert.deepEqual(await store.read(), { ...head(8), history: opening });
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(16 * 1024 * 1024 + 1)])
      await assert.rejects(store.retain(bytes), /limits\.exceeded/);
    await assert.rejects(store.retain(stale), /ballot\.state/);
    const candidate = Buffer.from(middle);
    const retaining = store.retain(candidate);
    candidate.fill(0);
    assert.deepEqual(await retaining, head(12));
    const observed = await store.read();
    assert.deepEqual(observed, { ...head(12), history: middle });
    observed.history.fill(0);
    assert.deepEqual(await store.read(), { ...head(12), history: middle });
    assert.deepEqual(await store.retain(middle), head(12));
    await assert.rejects(store.retain(opening), /stale-prefix/);
  } finally {
    store.close();
  }
  store.close();
  await assert.rejects(store.read(), /prefix-closed/);
  await assert.rejects(store.retain(valid), /prefix-closed/);
  for (const wrong of [
    { ...pins, election: pin },
    { ...pins, definition: election },
  ])
    await assert.rejects(openPrefix(path, wrong), /invalid-prefix/);

  const a = await openPrefix(path, pins);
  const b = await openPrefix(path, pins);
  try {
    assert.deepEqual(await a.read(), { ...head(12), history: middle });
    assert.deepEqual(await Promise.all([a.retain(valid), b.retain(valid)]), [head(13), head(13)]);
    // A valid reordering of signatures preserves the root but cannot replace
    // the exact checkpoint bytes already acknowledged to the caller.
    const signed = readNote(view.rules.note);
    const note = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
    const renewed = frameAdmissions({ ...view, rules: { ...view.rules, note } });
    assert(!renewed.equals(valid));
    await assert.rejects(b.retain(renewed), /stale-prefix/);
    assert.deepEqual(await a.read(), { ...head(13), history: valid });
  } finally {
    a.close();
    b.close();
  }
}

async function corruption() {
  // Leave a valid final history intact while damaging an earlier link.
  for (const sql of [
    "UPDATE prefix SET history=x'00' WHERE size=8",
    "UPDATE prefix SET root=lower(hex(zeroblob(32))) WHERE size=12",
    "UPDATE prefix SET code='wrong' WHERE size=8",
    "DELETE FROM prefix WHERE size=12",
    "DELETE FROM prefix",
  ]) {
    const copy = join(dir, "corrupt.sqlite");
    copyFileSync(path, copy);
    edit(copy, sql);
    await assert.rejects(openPrefix(copy, pins), /invalid-prefix/);
  }
  const current = await openPrefix(path, pins);
  try {
    assert.deepEqual(await current.read(), { ...head(13), history: valid });
    // A live reader remembers a tip even if the remaining rows form a valid chain.
    edit(path, "DELETE FROM prefix WHERE size=13");
    await assert.rejects(current.read(), /invalid-prefix/);
    await assert.rejects(current.retain(valid), /invalid-prefix/);
    renameSync(path, join(dir, "moved.sqlite"));
    await assert.rejects(current.read(), /ENOENT/);
    copyFileSync(join(dir, "moved.sqlite"), path);
    await assert.rejects(current.read(), /invalid-prefix/);
  } finally {
    current.close();
  }
}

async function competing() {
  const fields = definitionLines("tests/fixtures/views.txt");
  const raw = (i: number) => item(fields, i);
  const fixture = viewFixture();
  const common = { definition: fixture.pin, election: fixture.election };
  // One original ballot, then a shared replacement and two distinct votes.
  const branch = (which: "opening" | "later" | "fork") => {
    const first = which === "opening",
      fork = which === "fork";
    return frameAdmissions({
      rules: {
        locked: raw(0),
        head: raw(3),
        lock: raw(7),
        note: raw(first ? 30 : fork ? 31 : 6),
        prior: [],
        changes: [],
        ceremony: fields.slice(19, 25),
        entries: first ? fields.slice(9, 17) : [...fields.slice(9, 18), raw(fork ? 32 : 18)],
      },
      leaves: [[raw(4), raw(28)]],
      replacements: first ? [] : [[8, raw(26), raw(5)]],
      ballots: first
        ? [[raw(27), raw(28), [raw(29)]]]
        : [
            [raw(27), raw(28), [raw(29)]],
            [raw(fork ? 33 : 8), raw(5), [raw(fork ? 34 : 25)]],
          ],
    });
  };
  const race = join(dir, "race.sqlite");
  const left = branch("later"),
    right = branch("fork");
  const a = await openPrefix(race, common, branch("opening"));
  const b = await openPrefix(race, common);
  try {
    assert.deepEqual(await verifyHead(common, left), { size: 10, root: fixture.laterRoot });
    assert.deepEqual(await verifyHead(common, right), { size: 10, root: fixture.forkRoot });
    assert.notEqual(fixture.laterRoot, fixture.forkRoot);
    const [one, two] = await Promise.allSettled([a.retain(left), b.retain(right)]);
    assert.notEqual(one.status, two.status);
    const loser = one.status === "rejected" ? one : two;
    assert(loser.status === "rejected" && loser.reason instanceof Error);
    assert.equal(loser.reason.message, "stale-prefix");
    const expected =
      one.status === "fulfilled"
        ? { size: 10, root: fixture.laterRoot, history: left }
        : { size: 10, root: fixture.forkRoot, history: right };
    assert.deepEqual(await a.read(), expected);
    assert.deepEqual(await b.read(), expected);
  } finally {
    a.close();
    b.close();
  }
}

try {
  await storage();
  await corruption();
  await competing();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Witnessed prefix retention, restart, corruption, rollback and competing writers passed.",
);
