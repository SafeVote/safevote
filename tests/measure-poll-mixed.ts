// Test supervisor only. Count independent history preparations, including
// cancelled attempts. Never retain their arguments, replies or identifiers.
import assert from "node:assert/strict";
import { fieldsOf } from "./helpers.ts";
import type { Witness } from "../remote/format2/coordinator.ts";

interface PreparationReport {
  started: number;
  ready: number;
  dispatched: number;
  closed: number;
  peakOpen: number;
  sumLifetimeMs: number;
  sumCloseMs: number;
}

export function measurePreparations(
  original: Witness,
  now: () => number = () => performance.now(),
  expected: 6 | 8 = 6,
): { witness: Witness; begin(): void; finish(): PreparationReport } {
  let enabled = false;
  let started = 0,
    ready = 0,
    dispatched = 0,
    closed = 0,
    peakOpen = 0;
  let lifetime = 0,
    closing = 0;
  const witness: Witness = (text) => original(text);
  witness.prepareBallot = (history) => {
    assert(typeof original.prepareBallot === "function");
    if (!enabled) return original.prepareBallot(history);
    const at = now();
    const prepared = original.prepareBallot(history);
    started++;
    peakOpen = Math.max(peakOpen, started - closed);
    void prepared.ready.then(
      () => ready++,
      () => {},
    );
    return {
      ...prepared,
      witness(text) {
        dispatched++;
        return prepared.witness(text);
      },
      async close() {
        const before = now();
        await prepared.close();
        const end = now();
        closing += end - before;
        lifetime += end - at;
        closed++;
      },
    };
  };
  return {
    witness,
    begin() {
      assert(!enabled && !started);
      enabled = true;
    },
    finish() {
      assert(enabled && started === expected && closed === started && dispatched === 1);
      enabled = false;
      return {
        started,
        ready,
        dispatched,
        closed,
        peakOpen,
        sumLifetimeMs: Math.round(lifetime * 100) / 100,
        sumCloseMs: Math.round(closing * 100) / 100,
      };
    },
  };
}

export function checkedPreparations(raw: unknown, expected: 6 | 8 = 6): PreparationReport {
  const row = fieldsOf(raw);
  const { started, ready, dispatched, closed, peakOpen, sumLifetimeMs, sumCloseMs } = row;
  assert(typeof started === "number" && typeof closed === "number");
  assert(
    Object.keys(row).length === 7 && started === expected && dispatched === 1 && closed === started,
  );
  for (const n of [ready, peakOpen])
    assert(typeof n === "number" && Number.isInteger(n) && n > 0 && n <= started);
  assert(typeof ready === "number" && typeof peakOpen === "number" && peakOpen > 1);
  assert(typeof sumLifetimeMs === "number" && Number.isFinite(sumLifetimeMs) && sumLifetimeMs > 0);
  assert(typeof sumCloseMs === "number" && sumCloseMs >= 0 && sumCloseMs <= sumLifetimeMs);
  return { started, ready, dispatched, closed, peakOpen, sumLifetimeMs, sumCloseMs };
}
