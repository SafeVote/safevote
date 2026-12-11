// Both SQLite connections use the native verifier. Even the losing branch of
// the race has a valid witnessed checkpoint and a fully signed ballot.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix, readFrozenPrefix, readPrefix } from "../remote/format2/prefix.ts";
import {
  checkRecording,
  recordingRetainer,
  takeRecordingLink,
  verifyHead,
} from "../remote/format2/recording.ts";
import { statement } from "../remote/sqlite.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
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
    assert.deepEqual(await verifyHead(pins, renewed), head(13));
    await assert.rejects(b.retain(renewed), /stale-prefix/);
    await assert.rejects(b.freeze({ ...head(13), history: renewed }), /stale-prefix/);
    await assert.rejects(a.freeze({ ...head(12), history: middle }), /stale-prefix/);
    assert.equal((await a.state()).frozen, false);
    assert.deepEqual(await a.read(), { ...head(13), history: valid });
  } finally {
    a.close();
    b.close();
  }
}

// A database from the original writer has no user_version and a complete
// signed history at every checkpoint. Construct it without the current writer.
function originalStore(file: string) {
  const db = new DatabaseSync(file);
  try {
    chmodSync(file, 0o600);
    db.exec(`PRAGMA application_id=0x53565046;
      CREATE TABLE prefix (
        size INTEGER PRIMARY KEY CHECK(size BETWEEN 1 AND 256),
        root TEXT NOT NULL CHECK(length(CAST(root AS BLOB))=64),
        history BLOB NOT NULL CHECK(length(history) BETWEEN 1 AND 16777216),
        previous INTEGER NOT NULL UNIQUE CHECK(previous >= 0 AND previous < size),
        definition TEXT NOT NULL, code TEXT NOT NULL
      ) STRICT`);
    const insert = db.prepare("INSERT INTO prefix VALUES(?,?,?,?,?,?)");
    insert.run(8, head(8).root, opening, 0, pin, election);
    insert.run(12, head(12).root, middle, 8, pin, election);
  } finally {
    db.close();
  }
}

function storedHistories(file: string, version: number) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(
      statement<{ user_version: number }>(db, "PRAGMA user_version").get()?.user_version,
      version,
    );
    return statement<{ history: Uint8Array }>(db, "SELECT history FROM prefix ORDER BY size")
      .all()
      .map(({ history }) => Buffer.from(history));
  } finally {
    db.close();
  }
}

async function confirmedAppend() {
  const { submission } = draftFixture();
  const prior = { ...head(12), history: middle };
  const signed = readNote(view.rules.note);
  const note = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
  const alternate = frameAdmissions({ ...view, rules: { ...view.rules, note } });
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const old = readNote(item(fields, 47));
  fields[47] = Buffer.from(printNote({ text: old.text, lines: old.lines.toReversed() }));
  const renewed = item(amendedFixture(fields).prefixes, 4);
  assert(!renewed.equals(middle) && !alternate.equals(valid));
  async function confirm() {
    const input = Buffer.from(middle);
    const scope = { ...pins };
    const result = checkRecording(scope, input, submission, view.rules.note, true);
    input.fill(0);
    scope.election = pin;
    return result;
  }
  let checks = 0;
  function count(event: unknown) {
    if (
      event &&
      typeof event === "object" &&
      "process" in event &&
      event.process instanceof ChildProcess &&
      event.process.spawnargs[1] === "verify-admission-prefix"
    )
      checks++;
  }
  const channel = "tracing:child_process.spawn:start";
  subscribe(channel, count);
  try {
    for (const test of [
      "exact",
      "prior",
      "next",
      "copy",
      "edited",
      "cloned",
      "wrongPin",
      "wrongCode",
      "invalid",
    ]) {
      const store = await openPrefix(
        join(dir, "link-" + test),
        pins,
        test === "prior" ? renewed : middle,
      );
      try {
        const receipt = await confirm();
        if (test === "edited") receipt.history.fill(0);
        const candidate = test === "next" ? alternate : test === "invalid" ? stale : valid;
        checks = 0;
        const retain = recordingRetainer(
          test === "cloned" ? { ...receipt } : receipt,
          async (bytes) => {
            if (test === "wrongCode" || test === "wrongPin") {
              const scope =
                test === "wrongCode"
                  ? { ...pins, election: pin }
                  : { ...pins, definition: election };
              assert.equal(takeRecordingLink(bytes, scope, prior, bytes), undefined);
            }
            return store.retain(test === "copy" ? Buffer.from(bytes) : bytes);
          },
        )(candidate);
        if (test === "invalid") {
          await assert.rejects(retain, /ballot\.state/);
          assert.deepEqual(await store.read(), prior);
        } else {
          assert.deepEqual(await retain, head(13));
          assert.deepEqual((await store.read()).history, candidate);
        }
        assert.equal(checks, test === "exact" ? 0 : 1, test);
        // No retry can recover this proof, even with both original buffers.
        assert.equal(takeRecordingLink(candidate, pins, prior, candidate), undefined);
      } finally {
        store.close();
      }
    }
    const reused = await confirm();
    await assert.rejects(
      recordingRetainer(reused, async () => {
        throw Error("interrupted");
      })(valid),
      /interrupted/,
    );
    assert.equal(takeRecordingLink(valid, pins, prior, valid), undefined);
    await recordingRetainer(reused, async (bytes) => {
      assert.equal(takeRecordingLink(bytes, pins, prior, bytes), undefined);
      return head(13);
    })(valid);
  } finally {
    unsubscribe(channel, count);
  }
}

async function retainedPair() {
  const prior = { ...head(12), history: middle };
  const latest = { ...head(13), history: valid };
  // The same root can have different valid witness bytes. Replaying the
  // last append alone would lose this distinction when it replaces the note.
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const signed = readNote(item(fields, 47));
  fields[47] = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
  const renewed = item(amendedFixture(fields).prefixes, 4);
  assert(!renewed.equals(middle));
  assert.deepEqual(await verifyHead(pins, renewed), head(12));

  // A retained tip by itself or after a multi-position jump is insufficient.
  for (const initial of [valid, opening]) {
    const one = await openPrefix(join(dir, initial === valid ? "seeded" : "jump"), pins, initial);
    try {
      await one.retain(valid);
      const checkPair = one.confirmPrevious?.bind(one);
      assert(checkPair);
      assert.throws(() => checkPair(prior, latest), /stale-prefix/);
      assert.throws(() => checkPair({ ...head(8), history: opening }, latest), /stale-prefix/);
    } finally {
      one.close();
    }
  }

  const full = await openPrefix(join(dir, "limited"), pins, middle, middle.length);
  try {
    await assert.rejects(full.retain(valid), /limits\.exceeded/);
    assert.deepEqual(await full.read(), prior);
    const checkPair = full.confirmPrevious?.bind(full);
    assert(checkPair);
    assert.throws(() => checkPair(prior, latest), /stale-prefix/);
  } finally {
    full.close();
  }

  const reader = await openPrefix(path, pins);
  const confirm = reader.confirmPrevious?.bind(reader);
  const open = reader.confirmOpen?.bind(reader);
  assert(confirm && open);
  try {
    confirm(prior, latest);
    open(latest);
    assert.throws(() => open(prior), /stale-prefix/);
    assert.throws(() => open({ ...latest, history: renewed }), /stale-prefix/);
    assert.throws(() => open({ ...latest, root: prior.root }), /stale-prefix/);
    assert.throws(() => confirm({ ...prior, history: renewed }, latest), /stale-prefix/);
    assert.throws(() => confirm({ ...prior, root: latest.root }, latest), /stale-prefix/);
    assert.throws(() => confirm(prior, { ...latest, history: middle }), /stale-prefix/);
    assert.throws(() => confirm(prior, { ...latest, size: 14 }), /stale-prefix/);
    edit(path, "PRAGMA user_version=0; PRAGMA user_version=1");
    assert.throws(() => confirm(prior, latest), /stale-prefix/);
    assert.throws(() => open(latest), /stale-prefix/);
    await reader.state();
    open(latest);
    confirm(prior, latest);
  } finally {
    reader.close();
  }
  assert.throws(() => confirm(prior, latest), /prefix-closed/);
  assert.throws(() => open(latest), /prefix-closed/);
}

async function storageVersions() {
  const original = join(dir, "original.sqlite");
  originalStore(original);
  const reopened = await openPrefix(original, pins);
  try {
    assert.deepEqual(await reopened.read(), { ...head(12), history: middle });
    assert.deepEqual(await reopened.retain(valid), head(13));
    const checkPair = reopened.confirmPrevious?.bind(reopened);
    assert(checkPair);
    checkPair({ ...head(12), history: middle }, { ...head(13), history: valid });
  } finally {
    reopened.close();
  }

  // storage() already reopened and appended the same checkpoints to a new file.
  for (const file of [original, path]) {
    assert.deepEqual(await readPrefix(file, pins), { ...head(13), history: valid });
  }
  const full = storedHistories(original, 0);
  assert.deepEqual(full, [opening, middle, valid]);
  const compact = storedHistories(path, 1);
  assert.equal(compact.length, full.length);
  assert.deepEqual(item(compact, 0), opening);
  assert(item(compact, 1).length < middle.length);
  // Adding one ballot should avoid copying most of the signed history again.
  assert(item(compact, 2).length < valid.length / 2);

  const legacy = await openPrefix(original, pins);
  try {
    const confirm = legacy.confirmPrevious?.bind(legacy);
    assert(confirm);
    const prior = { ...head(12), history: middle };
    const latest = { ...head(13), history: valid };
    confirm(prior, latest);
    await legacy.freeze(latest);
    assert.throws(() => confirm(prior, latest), /stale-prefix/);
    assert.deepEqual(storedHistories(original, 2), full);
  } finally {
    legacy.close();
  }
  assert.deepEqual(await readFrozenPrefix(original, pins), { ...head(13), history: valid });
  edit(original, "PRAGMA user_version=3");
  await assert.rejects(readPrefix(original, pins), /invalid-prefix/);
}

async function freezing() {
  const file = join(dir, "freeze.sqlite");
  const expected = { ...head(8), history: opening };
  const writer = await openPrefix(file, pins, opening);
  const supervisor = await openPrefix(file, pins);
  const confirm = supervisor.confirmFrozen?.bind(supervisor);
  try {
    assert.deepEqual(await supervisor.state(), { ...expected, frozen: false });
    assert(confirm);
    assert.throws(() => confirm(expected), /stale-prefix/);
    await assert.rejects(readFrozenPrefix(file, pins), /stale-prefix/);
    await assert.rejects(supervisor.freeze({ ...expected, root: head(12).root }), /stale-prefix/);
    await assert.rejects(supervisor.freeze({ ...expected, size: 12 }), /stale-prefix/);

    // The append starts verifying against the open tip. A second connection
    // freezes that exact tip before the native verifier returns.
    await Promise.all([
      assert.rejects(writer.retain(middle), /stale-prefix/),
      supervisor.freeze(expected),
    ]);
    assert.deepEqual(await writer.state(), { ...expected, frozen: true });
    assert.equal(confirm(expected), undefined);
    assert.throws(() => supervisor.confirmOpen?.(expected), /stale-prefix/);
    assert.throws(() => confirm({ ...expected, size: 12 }), /stale-prefix/);
    assert.throws(() => confirm({ ...expected, root: head(12).root }), /stale-prefix/);
    const detached = await supervisor.state();
    detached.history.fill(0);
    assert.throws(() => confirm(detached), /stale-prefix/);
    confirm(expected);

    // Another connection restores identical content. The synchronous guard
    // must still refuse until the async reader verifies the new revision.
    edit(file, "PRAGMA user_version=1; PRAGMA user_version=3");
    assert.throws(() => confirm(expected), /stale-prefix/);
    assert.throws(() => confirm(expected), /stale-prefix/);
    assert.deepEqual(await supervisor.state(), { ...expected, frozen: true });
    confirm(expected);
    await supervisor.freeze(expected);
    await writer.freeze(expected);
    assert.deepEqual(await writer.retain(opening), head(8));
    assert.deepEqual(storedHistories(file, 3), [opening]);
  } finally {
    writer.close();
    supervisor.close();
  }

  assert.throws(() => confirm(expected), /prefix-closed/);

  const moved = join(dir, "moved-frozen.sqlite");
  const replacement = join(dir, "replacement.sqlite");
  copyFileSync(file, replacement);
  const live = await openPrefix(replacement, pins);
  try {
    const checkLive = live.confirmFrozen?.bind(live);
    assert(checkLive);
    checkLive(expected);
    renameSync(replacement, moved);
    assert.throws(() => checkLive(expected), /ENOENT/);
    copyFileSync(moved, replacement);
    assert.throws(() => checkLive(expected), /invalid-prefix/);
  } finally {
    live.close();
  }

  assert.deepEqual(await readFrozenPrefix(file, pins), expected);
  const reopened = await openPrefix(file, pins);
  try {
    await reopened.freeze(expected);
    await assert.rejects(reopened.freeze({ ...expected, history: middle }), /stale-prefix/);
    await assert.rejects(reopened.retain(middle), /stale-prefix/);
    assert.deepEqual(await reopened.state(), { ...expected, frozen: true });

    for (const sql of [
      "UPDATE frozen SET digest=lower(hex(zeroblob(32)))",
      "PRAGMA user_version=1",
      "DROP TABLE frozen",
    ]) {
      const damaged = join(dir, "damaged-freeze.sqlite");
      copyFileSync(file, damaged);
      edit(damaged, sql);
      await assert.rejects(openPrefix(damaged, pins), /invalid-prefix/);
    }

    edit(file, "DELETE FROM frozen");
    await assert.rejects(reopened.state(), /invalid-prefix/);
    await assert.rejects(openPrefix(file, pins), /invalid-prefix/);

    // Losing both the flag and the table looks like an earlier open store.
    // A connection that already observed the freeze must refuse that rollback.
    edit(file, "DROP TABLE frozen; PRAGMA user_version=1");
    await assert.rejects(reopened.state(), /invalid-prefix/);
    await assert.rejects(reopened.retain(middle), /invalid-prefix/);
    await assert.rejects(readFrozenPrefix(file, pins), /stale-prefix/);
  } finally {
    reopened.close();
  }
}

async function corruption() {
  // Reject schema changes and damaged earlier links even with the final row intact.
  for (const sql of [
    "PRAGMA user_version=4",
    "PRAGMA user_version=3",
    "PRAGMA user_version=2",
    "PRAGMA user_version=0",
    "UPDATE prefix SET history=substr(history,1,length(history)-1) WHERE size=12",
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
  await confirmedAppend();
  await storage();
  await retainedPair();
  await storageVersions();
  await freezing();
  await corruption();
  await competing();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Witnessed prefix retention, full and compact storage, freeze, restart, corruption, rollback and competing writers passed.",
);
