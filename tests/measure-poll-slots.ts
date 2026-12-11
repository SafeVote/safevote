// Development-only observation of the independent journal shared by the two
// primary stores. Only a successful journal write advances a timing boundary.
import assert from "node:assert/strict";
import type { CustodyAction } from "../remote/format2/reservation-custody.ts";
import { item } from "./helpers.ts";

interface SlotSummary {
  count: number;
  totalMs: number;
  reserveToWinnerMs: number;
  winnerToAckMs: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

const round = (x: number) => Math.round(x * 100) / 100;

function summary(spans: readonly { pending: number; toWinner: number }[]): SlotSummary {
  const sorted = spans.map((s) => s.pending).toSorted((a, b) => a - b);
  const count = sorted.length;
  const rank = (p: number) => (count ? round(item(sorted, Math.ceil(count * p) - 1)) : null);
  const total = spans.reduce((n, s) => n + s.pending, 0);
  const toWinner = spans.reduce((n, s) => n + s.toWinner, 0);
  return {
    count,
    totalMs: round(total),
    reserveToWinnerMs: round(toWinner),
    winnerToAckMs: round(total - toWinner),
    p50Ms: rank(0.5),
    p95Ms: rank(0.95),
    maxMs: rank(1),
  };
}

export function pendingSlots(
  count: number,
  now: () => number = () => performance.now(),
): {
  observe(kind: CustodyAction["kind"]): void;
  report(scheduled: number): { scheduled: SlotSummary; serial: SlotSummary };
} {
  assert(Number.isInteger(count) && count >= 2 && count <= 24);
  // One live slot. Keep bounded durations, never actions, positions or requests.
  const spans: { pending: number; toWinner: number }[] = [];
  let start: number | undefined;
  let winner: number | undefined;
  let invalid = false;
  return {
    observe(kind) {
      if (kind === "checkpoint") return;
      const time = now();
      if (kind === "reserve" && start === undefined && spans.length < count) start = time;
      else if (kind === "retain" && start !== undefined && time >= start && winner === undefined)
        winner = time;
      else if (
        kind === "acknowledge" &&
        start !== undefined &&
        winner !== undefined &&
        time >= winner
      ) {
        spans.push({ pending: time - start, toWinner: winner - start });
        start = winner = undefined;
      } else invalid = true; // Refuse the report, never interrupt a transaction.
    },
    report(scheduled) {
      assert(!invalid && start === undefined && spans.length === count, "Incomplete slot timings");
      assert(Number.isInteger(scheduled) && scheduled > 0 && scheduled <= count);
      return {
        scheduled: summary(spans.slice(0, scheduled)),
        serial: summary(spans.slice(scheduled)),
      };
    },
  };
}
