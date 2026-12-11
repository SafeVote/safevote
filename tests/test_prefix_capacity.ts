// Use the ordinary SQLite transactions and signed SVA1 packets. A smaller
// per-handle budget puts the last delta exactly one byte over the limit.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { encodeDelta } from "../remote/format2/prefix-delta.ts";
import { openPrefix, readFrozenPrefix } from "../remote/format2/prefix.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore, type Witness } from "../remote/format2/store.ts";
import { statement } from "../remote/sqlite.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { readNote } from "./reference/log.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes, valid } = amendedFixture(fields);
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const replaced = item(prefixes, 4);
const [, body, credential] = item(view.replacements, 0);
const { submission } = draftFixture();
const change = encodeDelta(opening, replaced);
const ballot = encodeDelta(replaced, valid);
const exact = opening.length + change.length + ballot.length;
const ceiling = 64 * 1024 * 1024;
const full = { message: "limits.exceeded" };
const dir = mkdtempSync(join(tmpdir(), "sv-capacity-"));
const file = join(dir, "prefix.sqlite");
const path = join(dir, "primary.sqlite");

function stored() {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return statement<{ history: Uint8Array }>(db, "SELECT history FROM prefix ORDER BY size")
      .all()
      .map(({ history }) => Buffer.from(history));
  } finally {
    db.close();
  }
}

function witness(note: Buffer): Witness {
  return async (text) => {
    assert(text.equals(readNote(note).text));
    return note;
  };
}
function unexpected(): never {
  throw Error("unexpected-signer");
}

async function guarded(maxBytes: number, create = false) {
  const prefix = await openPrefix(file, pins, undefined, maxBytes);
  const writer = "supervisor";
  const authority = openSqliteCustody(
    join(dir, "reservation.sqlite"),
    pins,
    create ? { writer, head: await prefix.read() } : undefined,
  );
  const primary = await openRecordingStore(path, pins, create ? opening : undefined, undefined, {
    writer,
    authority,
  });
  const store = withRetention(primary, pins, prefix);
  return {
    store,
    primary,
    prefix,
    authority,
    close() {
      store.close();
      authority.close();
      prefix.close();
    },
  };
}

async function exhaust() {
  const first = await guarded(exact - 1, true);
  const { prefix, primary, store } = first;
  try {
    const prior = await store.reissue(
      await store.head(),
      body,
      credential,
      witness(item(fields, 47)),
    );
    const saved = { size: 12, root: prior.root, history: replaced };
    assert.deepEqual(await prefix.read(), saved);
    // The primary commits the signed ballot. Its caller must not receive
    // a receipt before the independent copy has room for the exact winner.
    await assert.rejects(store.record(saved, submission, witness(view.rules.note)), full);
    assert((await primary.head()).history.equals(valid));
    assert.equal(first.authority.snapshot().serial, 4);
    assert.deepEqual(await prefix.state(), { ...saved, frozen: false });
    assert.deepEqual(stored(), [opening, change]);
    return saved;
  } finally {
    first.close();
  }
}

async function diskFull(last: Awaited<ReturnType<typeof exhaust>>) {
  // Repack this stopped test file with small pages so the ballot needs
  // new pages regardless of the host SQLite page size or prior free space.
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA page_size=1024; VACUUM");
  } finally {
    db.close();
  }
  const before = readFileSync(file);
  // max_page_count is per connection. The one-shot hook restores exec
  // before calling it and limits only the newly opened prefix handle.
  function limit(this: DatabaseSync, sql: string) {
    assert.equal(this.location(), realpathSync(file));
    this.exec(sql);
    assert.equal(this.prepare("PRAGMA page_size").get()?.["page_size"], 1024);
    assert.equal(this.prepare("PRAGMA freelist_count").get()?.["freelist_count"], 0);
    const pages = before.length / 1024;
    assert.equal(this.prepare(`PRAGMA max_page_count=${pages}`).get()?.["max_page_count"], pages);
  }
  mock.method(DatabaseSync.prototype, "exec", limit, { times: 1 });
  const limited = await guarded(ceiling);
  try {
    const failure = { code: "ERR_SQLITE_ERROR", errcode: 13 }; // SQLITE_FULL
    await assert.rejects(limited.store.record(last, submission, unexpected), failure);
    assert.deepEqual(await limited.prefix.read(), last);
    // SQLite rolled the whole transaction back. The same connection can
    // retry and must surface the original error again, without a receipt.
    await assert.rejects(limited.prefix.retain(valid), failure);
    assert.deepEqual(stored(), [opening, change]);
    assert.equal(limited.authority.snapshot().serial, 4);
    assert((await limited.primary.head()).history.equals(valid));
  } finally {
    limited.close();
  }
  assert.deepEqual(readFileSync(file), before);
  assert(!existsSync(file + "-journal"));
}

async function exercise() {
  for (const limit of [-1, 0, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, ceiling + 1])
    await assert.rejects(openPrefix(file, pins, opening, limit), full);
  await assert.rejects(openPrefix(file, pins, opening, opening.length - 1), full);
  assert(!existsSync(file));

  const initial = await openPrefix(file, pins, opening, opening.length);
  try {
    await assert.rejects(initial.retain(replaced), full);
    assert.deepEqual(stored(), [opening]);
  } finally {
    initial.close();
  }

  const last = await exhaust();
  // Restarting cannot acknowledge the pending copy or sign again. The old
  // checkpoint remains readable even under a tighter write budget.
  const blocked = await guarded(1);
  try {
    await assert.rejects(blocked.store.record(last, submission, unexpected), full);
    assert.deepEqual(await blocked.prefix.read(), last);
    assert.deepEqual(await blocked.prefix.retain(replaced), { size: last.size, root: last.root });
    assert.deepEqual(stored(), [opening, change]);
  } finally {
    blocked.close();
  }

  await diskFull(last);
  const recovered = await guarded(exact);
  const retry = recovered.store;
  try {
    const receipt = await retry.record(last, submission, unexpected);
    assert.equal(receipt.position, last.size);
    assert(receipt.history.equals(valid));
    const tip = { size: 13, root: receipt.root, history: valid };
    assert.deepEqual(await recovered.prefix.read(), tip);
    assert.deepEqual(await retry.record(last, submission, unexpected), receipt);
    assert.equal(recovered.authority.snapshot().serial, 4);
    assert.deepEqual(await retry.freeze(tip), tip);
    assert.deepEqual(stored(), [opening, change, ballot]);
  } finally {
    recovered.close();
  }
  const confirmed = await openPrefix(file, pins, undefined, ceiling);
  try {
    assert.deepEqual(await confirmed.read(), await readFrozenPrefix(file, pins));
    assert((await confirmed.read()).history.equals(valid));
  } finally {
    confirmed.close();
  }
}

try {
  await exercise();
  console.log(
    "Retention refused over-budget and SQLITE_FULL writes, then recovered the exact ballot without signing again.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
