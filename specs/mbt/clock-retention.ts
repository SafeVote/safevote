// Compare both committed SQLite rows with Quint, including the instant between
// the independent commit and the primary commit. A fresh reader cannot see
// the primary's tentative update even though the writer can.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { trace } from "./trace.ts";

const { pins, history, reissue, replacement } = await scheduledElection();
const key = replacement.credential;
const dir = mkdtempSync(join(tmpdir(), "sv-clock-traces-"));
const backup = join(dir, "opening.sqlite");

function model(name: string) {
  return trace(dir, "clock-retention", "clockRetention", name);
}

const integer = (value: number) => ({ "#bigint": String(value) });
function state(
  phase: string,
  event: string,
  primary: number,
  kept: number,
  peak: number,
  target = 0,
) {
  return {
    phase,
    event,
    primary: integer(primary),
    kept: integer(kept),
    peak: integer(peak),
    target: integer(target),
  };
}

function durable(path: string, sql: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare(sql).all();
    assert.equal(rows.length, 1);
    const high = rows[0]?.["high"];
    assert(typeof high === "number");
    return high;
  } finally {
    db.close();
  }
}

function unexpected(): never {
  throw Error("unexpected-signer");
}

async function replay(name: "sameHeadTest" | "gapTest" | "retryTest") {
  const file = join(dir, name);
  const retained = file + ".prefix";
  copyFileSync(backup, file);
  const prefix = await openPrefix(retained, pins, history);
  const opening = await prefix.read();
  prefix.close();
  const observed: ReturnType<typeof state>[] = [];
  let peak = 0;
  function check(phase: string, event: string, target = 0) {
    const primary = durable(
      file,
      "SELECT high FROM election WHERE NOT EXISTS(SELECT 1 FROM slots)",
    );
    const kept = durable(retained, "SELECT high FROM clock");
    peak = Math.max(peak, primary, kept);
    observed.push(state(phase, event, primary, kept, peak, target));
  }

  // Closing both handles between attempts also drops the prefix's cached tip.
  async function attempt(mode: "offline" | "crash" | "commit" | "recover" | "refuse" | "deny") {
    const restart = mode === "recover" || mode === "refuse" || mode === "deny";
    const saved = await openPrefix(retained, pins);
    const raw = await openRecordingStore(file, pins, undefined, () => (restart ? 100 : 200));
    const store = withRetention(raw, pins, {
      ...saved,
      async retainClock(prior, next) {
        assert(typeof saved.retainClock === "function");
        if (prior !== next && mode === "offline") throw Error("clock-offline");
        await saved.retainClock(prior, next);
        if (prior === next) return;
        check("retained", "retained", next);
        if (mode === "crash") throw Error("interrupted");
      },
    });
    try {
      assert.deepEqual(await raw.head(), opening);
      assert.deepEqual(await saved.read(), opening);
      const submit = () => store.reissue(opening, reissue, key, unexpected);
      if (restart) {
        const recovery = store.recoverPoll(history, reissue, key, unexpected);
        if (mode === "refuse") {
          await assert.rejects(recovery, /stale-prefix/);
          await assert.rejects(submit(), /stale-prefix/);
          check("stopped", "refused");
        } else {
          assert.deepEqual(await recovery, { head: opening, frozen: false });
          check("idle", "recovered");
          if (mode === "deny") {
            await assert.rejects(submit(), /outside-window/);
            check("idle", "denied");
          }
        }
      } else if (mode === "commit") {
        await assert.rejects(submit(), /outside-window/);
        check("idle", "committed");
      } else {
        await assert.rejects(submit(), mode === "offline" ? /clock-offline/ : /interrupted/);
        check("stopped", mode);
      }
    } finally {
      store.close();
      saved.close();
    }
  }

  check("idle", "init");
  if (name === "retryTest") {
    await attempt("offline");
    await attempt("recover");
    await attempt("commit");
    await attempt("deny");
  } else {
    await attempt(name === "gapTest" ? "crash" : "commit");
    if (name === "sameHeadTest") {
      copyFileSync(backup, file);
      check("stopped", "restored");
    }
    await attempt("refuse");
  }
  assert.deepEqual(observed, model(name), name);
  return observed;
}

try {
  (await openRecordingStore(backup, pins, history)).close();
  const restored = await replay("sameHeadTest");
  const gap = await replay("gapTest");
  const retry = await replay("retryTest");
  // Compare the two weakened models at the first point they diverge.
  // Never let a weakened rule drive a write on the real store.
  assert.deepEqual(gap[1], state("retained", "retained", 0, 200, 200, 200));
  assert.deepEqual(model("primaryFirstTest"), [
    gap[0],
    state("primary", "primary", 200, 0, 200, 200),
    state("stopped", "crash", 200, 0, 200),
    state("stopped", "restored", 0, 0, 200),
    state("idle", "recovered", 0, 0, 200),
    state("primary", "primary", 100, 0, 200, 100),
    state("idle", "admitted", 100, 100, 200),
  ]);
  assert.deepEqual(restored.at(-1), state("stopped", "refused", 0, 200, 200));
  assert.deepEqual(model("headOnlyTest"), [
    ...restored.slice(0, -1),
    state("idle", "recovered", 0, 200, 200),
    state("retained", "retained", 0, 200, 200, 100),
    state("idle", "admitted", 100, 200, 200),
  ]);
  console.log(
    restored.length + gap.length + retry.length,
    "SQLite clock retention states matched Quint and both weakened rules diverged as expected.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
