// Development-only observation of the independent journal shared by the two
// primary stores. Only a successful journal write advances a timing boundary.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { observeVerifier } from "./measure-poll-profile.ts";
import type { CustodyAction } from "../remote/format2/reservation-custody.ts";
import { item } from "./helpers.ts";

// Order for a fresh admission after its reservation. The service proposal
// precedes this boundary. Both part checks must run before final assembly.
const stages = [
  "propose-recording",
  "prepare-checkpoint",
  "intake",
  "verify-checkpoint-part",
  "witness",
  "verify-checkpoint-part",
  "finish-checkpoint",
  "recording-stream-confirm",
] as const;
type Span = { pending: number; toWinner: number; durations: number[] };

interface SlotSummary {
  beforeWinnerMs: Record<string, number>;
  count: number;
  totalMs: number;
  reserveToWinnerMs: number;
  winnerToAckMs: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

const round = (x: number) => Math.round(x * 100) / 100;

function summary(spans: readonly Span[]): SlotSummary {
  const sorted = spans.map((s) => s.pending).toSorted((a, b) => a - b);
  const count = sorted.length;
  const rank = (p: number) => (count ? round(item(sorted, Math.ceil(count * p) - 1)) : null);
  const total = spans.reduce((n, s) => n + s.pending, 0);
  const toWinner = spans.reduce((n, s) => n + s.toWinner, 0);
  const beforeWinnerMs: Record<string, number> = {};
  let measured = 0;
  for (const [index, name] of stages.entries()) {
    const ms = spans.reduce((n, s) => n + item(s.durations, index), 0);
    measured += ms;
    beforeWinnerMs[name] = (beforeWinnerMs[name] ?? 0) + ms;
  }
  beforeWinnerMs["other"] = toWinner - measured;
  for (const [name, ms] of Object.entries(beforeWinnerMs)) beforeWinnerMs[name] = round(ms);
  return {
    beforeWinnerMs,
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
  cast<T>(work: () => Promise<T>): Promise<T>;
  sign<T>(role: "intake" | "witness", work: () => Promise<T>): Promise<T>;
  observe(kind: CustodyAction["kind"]): void;
  report(scheduled: number): { scheduled: SlotSummary; serial: SlotSummary };
} {
  assert(Number.isInteger(count) && count >= 2 && count <= 24);
  // One live slot. Keep bounded durations, never actions, positions or requests.
  const spans: Span[] = [];
  let start: number | undefined;
  let winner: number | undefined;
  let invalid = false;
  type Attempt = { proposed: boolean };
  const context = new AsyncLocalStorage<Attempt>();
  let owner: Attempt | undefined;
  let durations: number[] = [];
  let active = false;
  function invalidate() {
    invalid = true;
  }
  function begin(name: string) {
    if (active || name !== stages[durations.length]) {
      invalidate();
      return invalidate;
    }
    active = true;
    const at = now();
    return () => {
      active = false;
      durations.push(now() - at);
    };
  }
  return {
    async cast(work) {
      const token: Attempt = { proposed: false };
      // The stream starts before reserve. Observe it in the originating cast
      // but charge only work inside its own reservation, never a rival's.
      const stop = observeVerifier(
        (name) => {
          if (owner === token) return begin(name);
          return () => {
            if (name === "recording-stream-proposal") token.proposed = true;
          };
        },
        () => {
          if (owner === token) invalidate();
        },
        () => context.getStore() === token,
      );
      try {
        return await context.run(token, work);
      } finally {
        stop();
        if (owner === token) {
          owner = undefined;
          invalidate();
        }
      }
    },
    async sign(role, work) {
      const finish = owner && context.getStore() === owner ? begin(role) : undefined;
      try {
        return await work();
      } finally {
        finish?.();
      }
    },
    observe(kind) {
      if (kind === "checkpoint") return;
      const time = now();
      if (kind === "reserve" && start === undefined && spans.length < count) {
        start = time;
        owner = context.getStore();
        if (!owner?.proposed) invalidate();
      } else if (
        kind === "retain" &&
        start !== undefined &&
        time >= start &&
        winner === undefined
      ) {
        if (context.getStore() !== owner || active || durations.length !== stages.length)
          invalid = true;
        owner = undefined;
        winner = time;
      } else if (
        kind === "acknowledge" &&
        start !== undefined &&
        winner !== undefined &&
        time >= winner
      ) {
        spans.push({ pending: time - start, toWinner: winner - start, durations });
        durations = [];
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
