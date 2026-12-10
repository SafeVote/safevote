// Interrupt the independent clock update on the second SQLite transaction.
// Dispatch has committed, but the reservation and its newer observation have not.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, reissue, replacement } = await scheduledElection();
const key = replacement.credential;

function inspect(path: string, retained: string, high: number, saved: number) {
  // Look directly at the durable rows, without calling any catch-up operation.
  const primary = new DatabaseSync(path, { readOnly: true });
  const prefix = new DatabaseSync(retained, { readOnly: true });
  try {
    const row = primary
      .prepare(`SELECT high, (SELECT count(*) FROM slots) AS slots,
      (SELECT count(*) FROM history) AS histories, (SELECT count(*) FROM frozen) AS frozen
      FROM election`)
      .get();
    assert.deepEqual({ ...row }, { high, slots: 0, histories: 1, frozen: 0 });
    assert.equal(prefix.prepare("SELECT high FROM clock").get()?.["high"], saved);
  } finally {
    primary.close();
    prefix.close();
  }
}

const cases = [
  { fault: "before", samples: 2, high: 100, saved: 100, refusal: /clock-unavailable/ },
  { fault: "after", samples: 2, high: 100, saved: 101, refusal: /clock-reply-lost/ },
  { fault: "missing", samples: 0, high: 0, saved: 0, refusal: /stale-prefix/ },
  { fault: "behind", samples: 1, high: 100, saved: 0, refusal: /stale-prefix/ },
] as const;

async function interrupt(dir: string, scenario: (typeof cases)[number]) {
  const { fault, high, saved, refusal } = scenario;
  const path = join(dir, fault + ".sqlite");
  const retained = join(dir, fault + "-prefix.sqlite");
  let samples = 0;
  let signatures = 0;
  function unexpected(): never {
    signatures++;
    throw Error("unexpected-signature");
  }
  const primary = await openRecordingStore(path, pins, history, () => 100 + samples++);
  const prefix = await openPrefix(retained, pins, history);
  const opening = await primary.head();
  const retainClock = prefix.retainClock?.bind(prefix);
  assert(retainClock);
  const injected: PrefixStore = {
    ...prefix,
    async retainClock(prior: number, next: number) {
      // Pass through comparisons and the dispatch observation. On reservation
      // fail either before writing or after the independent commit, before
      // the primary can commit its new slot.
      if (prior === 100 && next === 101) {
        if (fault === "before") throw Error("clock-unavailable");
        if (fault === "after") {
          await retainClock(prior, next);
          throw Error("clock-reply-lost");
        }
      }
      await retainClock(prior, next);
    },
  };
  if (fault === "missing") delete injected.retainClock;
  const store = withRetention(primary, pins, injected);
  try {
    // The reverse mismatch can arise if only the retained copy was restored.
    // Advance the primary alone without changing the signed history.
    if (fault === "behind") await assert.rejects(primary.freeze(opening), /still-open/);
    await assert.rejects(store.reissue(opening, reissue, key, unexpected), refusal);
    assert.equal(samples, scenario.samples);
    assert.equal(signatures, 0);
  } finally {
    store.close();
    prefix.close();
  }
  inspect(path, retained, high, saved);

  // Both files reopen and authenticate the same tip. Only equal clocks may
  // resume service. A later wall clock cannot authorize repairing a mismatch.
  const independent = await openPrefix(retained, pins);
  const reopened = withRetention(
    await openRecordingStore(path, pins, undefined, () => 150),
    pins,
    independent,
  );
  try {
    assert.deepEqual(await independent.read(), opening);
    const recovery = reopened.recoverPoll(history, reissue, key, unexpected);
    if (high === saved) {
      assert.deepEqual(await recovery, { head: opening, frozen: false });
      assert.equal(await reopened.resume(unexpected), undefined);
    } else {
      await assert.rejects(recovery, /stale-prefix/);
      await assert.rejects(reopened.head(), /stale-prefix/);
      await assert.rejects(reopened.resume(unexpected), /stale-prefix/);
      await assert.rejects(reopened.reissue(opening, reissue, key, unexpected), /stale-prefix/);
      await assert.rejects(reopened.freeze(opening), /stale-prefix/);
    }
    assert.equal(signatures, 0);
  } finally {
    reopened.close();
    independent.close();
  }
  inspect(path, retained, high, saved);
}

const dir = mkdtempSync(join(tmpdir(), "safevote-clock-interruption-"));
try {
  for (const scenario of cases) await interrupt(dir, scenario);
  console.log(
    "Interrupted SQLite clock retention rolled back reservations and refused unequal clocks on recovery.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
