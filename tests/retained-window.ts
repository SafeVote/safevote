// The cutoff changes neither the witnessed history nor the freeze marker.
// Replay an older physical database while keeping the independent prefix.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { openRecordingStore, type RecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";

type Copy = "current" | "backup";
interface Storage {
  open(copy: Copy, now: number, pins: Pins, history?: Buffer): Promise<RecordingStore>;
  snapshot(): Promise<void>;
  checkEmpty(copy: Copy, high: number): Promise<void>;
  checkTransfer?(pins: Pins, prefix: PrefixStore): Promise<void>;
}

export async function checkRestoredWindow(path: string, db: Storage): Promise<void> {
  const { pins, history, reissue, replacement } = await scheduledElection();
  const key = replacement.credential;
  let calls = 0;
  function unexpected(): never {
    calls++;
    throw Error("unexpected-signature");
  }
  const prefix = await openPrefix(path, pins, history);
  const first = withRetention(await db.open("current", 150, pins, history), pins, prefix);
  const head = await first.head();
  try {
    await assert.rejects(first.freeze(head), /still-open/);
    assert(typeof prefix.retainClock === "function");
    await prefix.retainClock(150, 150);
  } finally {
    first.close();
    prefix.close();
  }
  await db.snapshot();
  await db.checkEmpty("backup", 150);

  // A refused request alone must carry the cutoff across restart.
  const fresh = await openPrefix(path, pins);
  const current = withRetention(await db.open("current", 200, pins), pins, fresh);
  try {
    await assert.rejects(current.reissue(head, reissue, key, unexpected), /outside-window/);
    assert.deepEqual(await fresh.read(), head);
    assert(typeof fresh.retainClock === "function");
    await fresh.retainClock(200, 200);
  } finally {
    current.close();
    fresh.close();
  }

  // With the same clock rollback the intact database can still recover.
  // The backup lost only the cutoff. Refuse it before a new reservation.
  const boundary = { size: head.size, root: head.root, frozen: false };
  for (const copy of ["current", "backup"] as const) {
    const saved = await openPrefix(path, pins);
    const raw = await db.open(copy, 175, pins);
    try {
      assert.deepEqual(await raw.head(), head);
      assert.equal((await raw.state()).frozen, false);
      assert.deepEqual(await saved.read(), head);
      assert.equal((await saved.state()).frozen, false);
      const guarded = withRetention(raw, pins, saved);
      const recover = () => guarded.recoverPoll(history, reissue, key, unexpected, boundary);
      const retry = () => guarded.reissue(head, reissue, key, unexpected);
      if (copy === "current") {
        assert.deepEqual((await recover()).head, head);
        await assert.rejects(retry(), /outside-window/);
      } else {
        await assert.rejects(guarded.state(), /stale-prefix/);
        await assert.rejects(recover(), /stale-prefix/);
        await assert.rejects(retry(), /stale-prefix/);
        await db.checkTransfer?.(pins, saved);
      }
      assert(typeof saved.retainClock === "function");
      await saved.retainClock(200, 200);
      assert.equal(calls, 0);
    } finally {
      raw.close();
      saved.close();
    }
    await db.checkEmpty(copy, copy === "current" ? 200 : 150);
  }
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), "safevote-restore-window-"));
  try {
    await checkRestoredWindow(join(dir, "prefix.sqlite"), {
      open: (copy, now, pins, initial) =>
        openRecordingStore(join(dir, copy), pins, initial, () => now),
      async snapshot() {
        // The last SQLite connection is closed, so the WAL is checkpointed.
        copyFileSync(join(dir, "current"), join(dir, "backup"));
      },
      async checkEmpty(copy, high) {
        const db = new DatabaseSync(join(dir, copy), { readOnly: true });
        try {
          assert.equal(db.prepare("SELECT high FROM election").get()?.["high"], high);
          assert.equal(db.prepare("SELECT 1 FROM slots").get(), undefined);
        } finally {
          db.close();
        }
      },
    });
    console.log("SQLite: the retained cutoff blocks a same-head backup before signing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
