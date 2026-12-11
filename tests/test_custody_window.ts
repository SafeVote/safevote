// A scheduled poll needs both independent records. Keep the custody slot
// across a witness outage, an observed cutoff and a restart of all three stores.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, reissue, replacement, operators } = await scheduledElection();
const head = await verifyHead(pins, history);
const key = replacement.credential;
const request = { position: head.size, payload: reissue, credential: key };
const writer = "sv_scheduled";
const dir = mkdtempSync(join(tmpdir(), "sv-guarded-window-"));
const path = join(dir, "primary.sqlite");
const retained = join(dir, "prefix.sqlite");
const journal = join(dir, "custody.sqlite");
let interrupted: Buffer | undefined;
let now = 199; // Signed window [100, 200).

function unexpected(): never {
  assert.fail("unexpected witness request");
}

// Observe commits without asking the coordinator to catch either copy up.
function inspect(high: number, stage: "empty" | "pending" | "committed") {
  const primary = new DatabaseSync(path, { readOnly: true });
  const prefix = new DatabaseSync(retained, { readOnly: true });
  try {
    const row = primary
      .prepare(`
      SELECT high, (SELECT count(*) FROM slots) AS slots,
        (SELECT count(note) FROM slots) AS signed, (SELECT count(*) FROM frozen) AS frozen
      FROM election
    `)
      .get();
    assert.deepEqual(
      { ...row },
      {
        high,
        slots: Number(stage !== "empty"),
        signed: Number(stage === "committed"),
        frozen: 0,
      },
    );
    assert.equal(prefix.prepare("SELECT high FROM clock").get()?.["high"], high);
  } finally {
    primary.close();
    prefix.close();
  }
}

async function reserve() {
  const authority = openSqliteCustody(journal, pins, { writer, head });
  const prefix = await openPrefix(retained, pins, history);
  let online = true;
  const raw = await openRecordingStore(path, pins, history, () => now, {
    writer,
    authority: {
      id: authority.id,
      snapshot() {
        if (!online) throw Error("custody-offline");
        return authority.snapshot();
      },
      change: (prior, action) => authority.change(prior, action),
    },
  });
  const store = withRetention(raw, pins, prefix);
  try {
    await assert.rejects(raw.head(), /custody-unsupported/);
    await assert.rejects(raw.reissue(head, reissue, key, unexpected), /custody-unsupported/);
    const incomplete = { ...prefix };
    delete incomplete.retainClock;
    await assert.rejects(
      withRetention(raw, pins, incomplete).reissue(head, reissue, key, unexpected),
      /stale-prefix/,
    );
    inspect(0, "empty");
    assert.equal(authority.snapshot().serial, 0);

    await assert.rejects(
      store.reissue(head, reissue, key, async (checkpoint) => {
        inspect(199, "pending");
        assert.deepEqual(authority.snapshot().pending, request);
        now = 200;
        interrupted = Buffer.from(checkpoint);
        throw Error("signer-offline");
      }),
      /signer-offline/,
    );

    // An unavailable authority cannot clear a reservation or dispatch it.
    online = false;
    await assert.rejects(store.reissue(head, reissue, key, unexpected), /custody-offline/);
    inspect(199, "pending");
    online = true;

    // Only the credential differs. Its refusal observes the deadline
    // without changing the tip or displacing the pending request.
    const rival = Buffer.from(key);
    rival[0] = (key[0] ?? 0) ^ 1;
    // With the wrong mode, even this refusal must leave both clocks untouched.
    const before = authority.snapshot();
    await assert.rejects(openRecordingStore(path, pins), /custody-mismatch/);
    const edit = new DatabaseSync(path);
    try {
      edit.exec("UPDATE election SET custody_id='ordinary'");
      await assert.rejects(store.reissue(head, reissue, rival, unexpected), /custody-mismatch/);
      inspect(199, "pending");
      assert.deepEqual(authority.snapshot(), before);
      edit.prepare("UPDATE election SET custody_id=?").run(authority.id);
    } finally {
      edit.close();
    }

    await assert.rejects(store.reissue(head, reissue, rival, unexpected), /recording-pending/);
    await assert.rejects(store.freeze(head), /recording-pending/);
    assert.equal(authority.snapshot().freeze, "open");
    inspect(200, "pending");
    assert.deepEqual(await prefix.read(), { ...head, history });
    assert.deepEqual(authority.snapshot().pending, request);
    assert.equal(authority.snapshot().serial, 1);
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

async function retry() {
  now = 201;
  const authority = openSqliteCustody(journal, pins);
  const prefix = await openPrefix(retained, pins);
  const raw = await openRecordingStore(path, pins, undefined, () => now, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  try {
    inspect(200, "pending");
    let signatures = 0;
    const result = await store.reissue(head, reissue, key, async (checkpoint) => {
      assert.deepEqual(authority.snapshot().pending, request);
      assert.deepEqual(checkpoint, interrupted);
      signatures++;
      return operators.witness(checkpoint);
    });
    assert.equal(signatures, 1);
    const tip = await store.head();
    assert.equal(tip.size, head.size + 1);
    assert.deepEqual(tip.history, result.history);
    assert.deepEqual(await prefix.read(), tip);
    const saved = authority.snapshot();
    assert.equal(saved.serial, 2);
    assert.equal(saved.pending, null);
    assert.deepEqual(saved.head, { size: tip.size, root: tip.root });
    assert.deepEqual(await store.reissue(head, reissue, key, unexpected), result);
    await assert.rejects(raw.freeze(tip), /custody-unsupported/);
    assert.equal((await prefix.state()).frozen, false);

    // The clock moving back inside the interval cannot reopen voting.
    now = 199;
    await assert.rejects(store.record(tip, Buffer.of(1), unexpected), /outside-window/);
    assert.deepEqual(authority.snapshot(), saved);
    inspect(200, "committed");

    // The exact acknowledged replacement is no longer releasable once the
    // independent authority has durably stopped intake.
    now = 200;
    assert.deepEqual(await store.freeze(tip), tip);
    const frozen = authority.snapshot();
    assert.equal(frozen.freeze, "frozen");
    assert.equal(frozen.serial, saved.serial + 2);
    assert.deepEqual(await prefix.state(), { ...tip, frozen: true });
    await assert.rejects(store.reissue(head, reissue, key, unexpected), /recording-frozen/);
    const boundary = { size: tip.size, root: tip.root, frozen: true };
    assert.deepEqual(await store.recoverPoll(history, reissue, key, unexpected, boundary), {
      frozen: true,
      head: tip,
      replacement: { before: { ...head, history }, result },
    });
    await assert.rejects(
      raw.recoverPoll(history, reissue, key, unexpected, boundary),
      /custody-unsupported/,
    );
    await assert.rejects(
      store.recoverPoll(history, reissue, Buffer.of(1), unexpected, boundary),
      /unexpected-replacement/,
    );
    await assert.rejects(store.resume(unexpected), /recording-frozen/);
    assert.deepEqual(authority.snapshot(), frozen);
    return tip;
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

// Roll back only the clocks on stopped copies. A fresh connection has no
// memory of the earlier cutoff, and both frozen markers still agree.
function earlierClock(file: string, table: "election" | "clock") {
  const copy = file + ".earlier";
  copyFileSync(file, copy);
  const db = new DatabaseSync(copy);
  try {
    assert.equal(db.prepare(`UPDATE ${table} SET high=199 WHERE high=200`).run().changes, 1);
  } finally {
    db.close();
  }
  return copy;
}

async function recoverFrozen(tip: Awaited<ReturnType<typeof retry>>, fault: "clock" | "fence") {
  const rollback = fault === "clock";
  const authority = openSqliteCustody(journal, pins);
  const prefix = await openPrefix(rollback ? earlierClock(retained, "clock") : retained, pins);
  const raw = await openRecordingStore(
    rollback ? earlierClock(path, "election") : path,
    pins,
    undefined,
    unexpected,
    { writer, authority },
  );
  try {
    const frozen = authority.snapshot();
    const confirmFrozen = prefix.confirmFrozen?.bind(prefix);
    assert(confirmFrozen);
    let checks = 0;
    const store = withRetention(raw, pins, {
      ...prefix,
      confirmFrozen(expected) {
        confirmFrozen(expected);
        // Fence after the first locked read has begun, before it returns.
        if (!rollback && ++checks === 2) authority.change(frozen, { kind: "fence" });
      },
    });
    const boundary = { ...tip, frozen: true };
    assert.deepEqual(await store.state(), boundary);
    await assert.rejects(
      store.recoverPoll(history, reissue, key, unexpected, boundary),
      rollback ? /stale-prefix/ : /custody-mismatch/,
    );
    assert.deepEqual(await prefix.state(), boundary);
    assert.deepEqual(
      authority.snapshot(),
      rollback ? frozen : { ...frozen, fenced: true, serial: frozen.serial + 1 },
    );
  } finally {
    raw.close();
    prefix.close();
    authority.close();
  }
}

try {
  await reserve();
  const tip = await retry();
  await recoverFrozen(tip, "clock");
  await recoverFrozen(tip, "fence");
  console.log("Scheduled custody preserved the cutoff and completed only the pending replacement.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
