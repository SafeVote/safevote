// Compare stopped SQLite files. A matching head and clock cannot establish
// which writer still has a reservation or whether another signature exists.
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix, readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { compareRecovery } from "../remote/format2/recovery-snapshot.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { readPrimary } from "../remote/format2/sqlite-snapshot.ts";
import { openRecordingStore, type RecordingStore } from "../remote/format2/store.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { scheduledElection } from "./recording-window.ts";
import { printNote, readNote } from "./reference/log.ts";

const dir = mkdtempSync(join(tmpdir(), "safevote-snapshots-"));
const file = (name: string) => join(dir, name + ".sqlite");
function inventory() {
  return readdirSync(dir)
    .toSorted()
    .map((name) => {
      const path = join(dir, name);
      const { ino, mode, mtimeNs, ctimeNs } = statSync(path, { bigint: true });
      return { name, ino, mode, mtimeNs, ctimeNs, bytes: readFileSync(path) };
    });
}
async function readOnly<T>(inspect: () => Promise<T>): Promise<T> {
  const before = inventory();
  const changed = statSync(dir, { bigint: true }).mtimeNs;
  try {
    return await inspect();
  } finally {
    // Includes newly created SQLite sidecars and failed reader attempts.
    assert.deepEqual(inventory(), before);
    assert.equal(statSync(dir, { bigint: true }).mtimeNs, changed);
  }
}
function damage(source: string, sql: string) {
  const path = file("damaged");
  copyFileSync(source, path);
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys=OFF; " + sql);
  } finally {
    db.close();
  }
  return path;
}
const equal = {
  history: "identical",
  clock: "equal",
  freeze: "equal",
  pending: false,
  stages: [],
  authority: "unknown",
};

async function scheduled() {
  const { pins, history, reissue, replacement, operators } = await scheduledElection();
  const path = file("primary #1");
  const older = file("before-reservation");
  const retained = file("retained");
  const inspect = (source: string) => readPrimary(source, pins, history);
  async function run<T>(
    now: number,
    action: (store: RecordingStore) => Promise<T>,
    opening?: Buffer,
  ) {
    const prefix = await openPrefix(retained, pins, opening);
    try {
      const store = withRetention(
        await openRecordingStore(path, pins, opening, () => now),
        pins,
        prefix,
      );
      try {
        return await action(store);
      } finally {
        store.close();
      }
    } finally {
      prefix.close();
    }
  }
  const head = await run(
    150,
    async (store) => {
      const opening = await store.head();
      await assert.rejects(store.freeze(opening), /still-open/);
      return opening;
    },
    history,
  );
  // Close the last writer before copying a WAL-mode database. The next
  // reservation occurs in the same second and never receives its signature.
  copyFileSync(path, older);
  await run(150, (store) =>
    assert.rejects(
      store.reissue(head, reissue, replacement.credential, async () => {
        throw Error("witness-offline");
      }),
      /witness-offline/,
    ),
  );
  const empty = damage(path, "UPDATE slots SET payload=x''");
  await readOnly(() => assert.rejects(inspect(empty), /damaged-history/));
  const copies = await readOnly(async () => {
    const before = await inspect(older);
    const current = await inspect(path);
    const saved = await readRetainedSnapshot(retained, pins);
    assert.deepEqual(saved, { ...head, frozen: false, high: 150 });
    assert.deepEqual(before, { ...saved, pending: false, stages: [] });
    assert.deepEqual(current, { ...before, pending: true });
    assert.deepEqual(await compareRecovery(pins, before, saved), equal);
    assert.deepEqual(await compareRecovery(pins, current, saved), { ...equal, pending: true });
    await assert.rejects(readPrimary(file("absent"), pins, history), { code: "ENOENT" });
    await assert.rejects(
      readPrimary(path, { ...pins, election: pins.definition }, history),
      /wrong-election/,
    );
    await assert.rejects(readPrimary(path, pins, history.subarray(1)), /wrong-opening/);
    return { before, current, saved };
  });
  const { before, current, saved } = copies;

  // Reopen only to create later comparison material. A refused freeze at
  // the cutoff advances time even though the pending row holds up closing.
  await run(200, (store) => assert.rejects(store.freeze(head), /recording-pending/));
  await readOnly(async () => {
    const advanced = await inspect(path);
    const high = await readRetainedSnapshot(retained, pins);
    assert.deepEqual(advanced, { ...current, high: 200 });
    assert.deepEqual(high, { ...saved, high: 200 });
    assert.deepEqual(await compareRecovery(pins, before, high), {
      ...equal,
      clock: "retained-ahead",
    });
    assert.deepEqual(await compareRecovery(pins, advanced, saved), {
      ...equal,
      clock: "primary-ahead",
      pending: true,
    });
  });

  await run(200, async (closing) => {
    const resumed = await closing.resume(async (note) => operators.witness(note));
    assert(resumed && "handle" in resumed);
    await assert.rejects(
      closing.finalize(
        await closing.head(),
        {
          ...operators,
          async voting() {
            throw Error("voting-offline");
          },
        },
        "rehearsal",
      ),
      /voting-offline/,
    );
  });
  await readOnly(async () => {
    const stopped = await inspect(path);
    const frozen = await readRetainedSnapshot(retained, pins);
    assert.deepEqual(stopped, { ...frozen, pending: false, stages: ["freeze"] });
    assert.deepEqual(await compareRecovery(pins, stopped, frozen), {
      ...equal,
      stages: ["freeze"],
    });
    assert.deepEqual(await compareRecovery(pins, stopped, saved), {
      ...equal,
      history: "primary-ahead",
      clock: "primary-ahead",
      freeze: "primary-only",
      stages: ["freeze"],
    });
    assert.deepEqual(await compareRecovery(pins, current, frozen), {
      ...equal,
      history: "retained-ahead",
      clock: "retained-ahead",
      freeze: "retained-only",
      pending: true,
    });
    await assert.rejects(
      compareRecovery(pins, { ...stopped, size: stopped.size + 1 }, frozen),
      /damaged-history/,
    );
    await assert.rejects(
      compareRecovery(pins, stopped, { ...frozen, root: head.root }),
      /damaged-history/,
    );
    await assert.rejects(
      compareRecovery(pins, stopped, { ...frozen, high: 199 }),
      /damaged-history/,
    );
  });
  // Replacing the stopped source while Lean checks its detached bytes
  // invalidates the read even if the replacement contains identical bytes.
  const clone = file("clone");
  copyFileSync(older, clone);
  const replaced = assert.rejects(inspect(older), /invalid-primary/);
  renameSync(clone, older);
  await replaced;
  const broken = damage(path, "UPDATE journal SET stage='voting'");
  await readOnly(() => assert.rejects(inspect(broken), /journal-corrupt/));
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    const stopped = file("sidecar" + suffix);
    copyFileSync(path, stopped);
    writeFileSync(stopped + suffix, "");
    await readOnly(() => assert.rejects(inspect(stopped), /invalid-primary/));
    copyFileSync(retained, stopped);
    await readOnly(() => assert.rejects(readRetainedSnapshot(stopped, pins), /invalid-prefix/));
  }

  // Exercise the independent reader while a cached writer advances the
  // cutoff and freezes the same history. Never combine the old time with
  // the new freeze marker, even if the write overlaps native verification.
  const race = file("race");
  const writer = await openPrefix(race, pins, history);
  try {
    assert(typeof writer.retainClock === "function");
    await writer.retainClock(0, 150);
    const reading = assert.rejects(readRetainedSnapshot(race, pins), /invalid-prefix/);
    await writer.retainClock(150, 200);
    await writer.freeze(head);
    await reading;
    assert.deepEqual(await readRetainedSnapshot(race, pins), { ...head, high: 200, frozen: true });
  } finally {
    writer.close();
  }
}

async function manual() {
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const { pin, election, prefixes, view, valid } = amendedFixture(fields);
  const pins = { definition: pin, election };
  const opening = item(prefixes, 3);
  const [, body, key] = item(view.replacements, 0);
  const path = file("manual");
  const store = await openRecordingStore(path, pins, opening);
  try {
    await store.reissue(await store.head(), body, key, async () => item(fields, 47));
    const receipt = await store.record(
      await store.head(),
      draftFixture().submission,
      async () => view.rules.note,
    );
    assert.deepEqual(receipt.history, valid);
  } finally {
    store.close();
  }
  // Valid signatures in a different order preserve the log root but change
  // the bytes. Neither party gets authority from an equal root.
  const signed = readNote(view.rules.note);
  const note = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
  const alternate = frameAdmissions({ ...view, rules: { ...view.rules, note } });
  const retained = file("alternate");
  (await openPrefix(retained, pins, alternate)).close();
  const inspect = (source: string) => readPrimary(source, pins, opening);
  await readOnly(async () => {
    const primary = await inspect(path);
    const saved = await readRetainedSnapshot(retained, pins);
    assert.equal(primary.high, null);
    assert.equal(saved.high, null);
    assert.equal(primary.root, saved.root);
    assert.equal(primary.size, saved.size);
    assert(!primary.history.equals(saved.history));
    assert.deepEqual(await compareRecovery(pins, primary, saved), {
      ...equal,
      history: "different",
      clock: "manual",
    });
  });
  for (const sql of [
    "DELETE FROM history WHERE size=12",
    "UPDATE history SET history=x'' WHERE size=12",
    "DELETE FROM slots WHERE position=11",
    "UPDATE history SET root=lower(hex(zeroblob(32))) WHERE size=13",
  ]) {
    const broken = damage(path, sql);
    await readOnly(() => assert.rejects(inspect(broken), /damaged-history/));
  }
  const broken = damage(
    path,
    "UPDATE history SET history=substr(history,1,length(history)-1) WHERE size=13",
  );
  await readOnly(() => assert.rejects(inspect(broken), /invalid-wire/));
}

try {
  await manual();
  await scheduled();
  console.log(
    "Stopped SQLite comparison checked pending work, clocks, history, freeze and journal without writes.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
