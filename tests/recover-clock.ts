// Stopped same-writer repair. Each adapter uses the original signed opening
// and a real primary transaction. Only the test harness controls time.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import type { ClockRepair } from "../remote/format2/recover-clock.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { scheduledElection } from "./recording-window.ts";

interface Adapter {
  open(pins: Pins, initial: Buffer | undefined, binding: CustodyBinding): Promise<RecordingStore>;
  repair(
    pins: Pins,
    binding: CustodyBinding,
    prefix: PrefixStore,
    prior: ClockRepair,
  ): Promise<void>;
  setTime(time: number): Promise<void>;
  high(): Promise<number>;
  replaceNote(note: Buffer): Promise<void>;
}

export async function checkClockRepair(
  dir: string,
  writer: string,
  adapter: Adapter,
): Promise<void> {
  const { pins, history, reissue, replacement, operators } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const authority = openSqliteCustody(join(dir, "reservation.sqlite"), pins, { writer, head });
  const binding = { writer, authority };
  const prefix = await openPrefix(join(dir, "prefix.sqlite"), pins, history);
  const stopped: PrefixStore = {
    ...prefix,
    async retainClock(before, after, expected) {
      assert(typeof prefix.retainClock === "function");
      await prefix.retainClock(before, after, expected);
      if (after > before) throw Error("interrupted");
    },
  };
  const repair = (prior: ClockRepair, kept = prefix) => adapter.repair(pins, binding, kept, prior);
  const compare = async (primary: number, retained: number) => {
    assert.equal(await adapter.high(), primary);
    assert(typeof prefix.retainClock === "function");
    await prefix.retainClock(retained, retained);
  };
  try {
    // No slots yet. A denied early freeze can persist only its observation
    // in the retained clock. Normal reopen cannot silently reconcile it.
    await adapter.setTime(150);
    const initial = withRetention(await adapter.open(pins, history, binding), pins, stopped);
    try {
      await assert.rejects(initial.freeze(head), /interrupted/);
    } finally {
      initial.close();
    }
    await compare(0, 150);
    const empty: ClockRepair = {
      opening: history,
      reservationId: authority.id,
      custody: authority.snapshot(),
      historyDigest: hash("sha256", history),
      primaryHigh: 0,
      retainedHigh: 150,
    };
    await assert.rejects(repair({ ...empty, historyDigest: "0".repeat(64) }), /custody-mismatch/);
    await assert.rejects(repair({ ...empty, reservationId: "0".repeat(64) }), /custody-mismatch/);
    await assert.rejects(repair({ ...empty, primaryHigh: 150 }), /stale-prefix/);
    await assert.rejects(repair({ ...empty, retainedHigh: 149 }), /stale-prefix/);
    // A reservation can have committed in custody while its primary write
    // rolled back. The original tip is still signed, but no longer idle.
    const interrupted = join(dir, "interrupted.sqlite");
    copyFileSync(join(dir, "reservation.sqlite"), interrupted);
    const lost = openSqliteCustody(interrupted, pins);
    try {
      const pending = lost.change(empty.custody, {
        kind: "reserve",
        reservation: { position: head.size, payload: reissue, credential: replacement.credential },
      });
      for (const custody of [empty.custody, pending]) {
        await assert.rejects(
          adapter.repair(pins, { writer, authority: lost }, prefix, { ...empty, custody }),
          /custody-mismatch/,
        );
      }
      assert.deepEqual(lost.snapshot(), pending);
    } finally {
      lost.close();
    }
    await compare(0, 150);
    await repair(empty);
    await compare(150, 150);
    const next = withRetention(await adapter.open(pins, undefined, binding), pins, stopped);
    const result = await next.reissue(head, reissue, replacement.credential, async (text) =>
      operators.witness(text),
    );
    const tip = await next.head();
    assert(tip.history.equals(result.history));
    try {
      await adapter.setTime(200);
      await assert.rejects(next.freeze(tip), /interrupted/);
      await assert.rejects(next.head(), /stale-prefix/);
    } finally {
      next.close();
    }
    await compare(150, 200);
    const prior: ClockRepair = {
      ...empty,
      custody: authority.snapshot(),
      primaryHigh: 150,
      retainedHigh: 200,
      historyDigest: hash("sha256", result.history),
    };
    const winner = prior.custody.winner;
    assert(winner);
    await assert.rejects(repair(empty), /custody-mismatch/);
    await assert.rejects(repair({ ...prior, primaryHigh: 149 }), /stale-prefix/);
    await assert.rejects(repair({ ...prior, opening: result.history }), /custody-mismatch/);
    await adapter.replaceNote(Buffer.of(1));
    await assert.rejects(repair(prior));
    await adapter.replaceNote(winner.note);
    await adapter.setTime(199);
    await assert.rejects(repair(prior), /stale-prefix/);
    await compare(150, 200);
    // The primary rolls back a second time. A changed gap requires a new
    // review. Neither the first approval nor a low sample can repair it.
    await adapter.setTime(205);
    await assert.rejects(repair(prior, stopped), /interrupted/);
    await compare(150, 205);
    await assert.rejects(repair(prior), /stale-prefix/);
    const reviewed = { ...prior, retainedHigh: 205 };
    await adapter.setTime(200);
    await assert.rejects(repair(reviewed), /stale-prefix/);
    await adapter.setTime(210);
    await repair(reviewed);
    await compare(210, 210);
    // Lost response. A later wall clock must not change either high or
    // allow a different digest despite the now-equal clocks.
    await adapter.setTime(250);
    await repair(reviewed);
    await assert.rejects(
      repair({ ...reviewed, historyDigest: empty.historyDigest }),
      /custody-mismatch/,
    );
    await compare(210, 210);
    assert.deepEqual(authority.snapshot(), prior.custody);
    const reopened = withRetention(await adapter.open(pins, undefined, binding), pins, prefix);
    try {
      assert.deepEqual(await reopened.head(), tip);
      await reopened.freeze(tip);
    } finally {
      reopened.close();
    }
    await assert.rejects(repair(reviewed), /custody-mismatch/);
  } finally {
    authority.close();
    prefix.close();
  }
}
