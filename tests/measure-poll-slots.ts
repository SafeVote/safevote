// Development-only observation of the independent journal shared by the two
// primary stores. Only a successful journal write advances a timing boundary.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterReserve as stages, observeVerifier } from "./measure-poll-profile.ts";
import type { CustodyAction } from "../remote/format2/reservation-custody.ts";
import { failure } from "../remote/format2/routes.ts";
import { fieldsOf, item } from "./helpers.ts";

// Only these fixed counters cross the measurement channel. Never forward an
// exception, database detail, request, position or individual timing.
const faults = [
  "custody-mismatch",
  "stale-prefix",
  "damaged-history",
  "invalid-prefix",
  "invalid-custody",
  "witness-signer-mismatch",
  "witness-signer-unresolved",
  "other",
] as const;
const database = new Map([
  ["40001", "serialization"],
  ["40P01", "deadlock"],
  ["55P03", "lock-unavailable"],
  ["57014", "query-cancelled"],
  ["ERR_SQLITE_ERROR", "sqlite"],
]);

export function admissionDiagnostic(value: unknown): string {
  const counters = fieldsOf(value);
  const safe: Record<string, number> = {};
  for (const name of ["reserved", "retained", "acknowledged", ...faults, ...database.values()]) {
    const n = counters[name];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw Error("Invalid counters");
    if (n) safe[name] = n;
  }
  return "Scheduled admission totals " + JSON.stringify(safe);
}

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
  diagnostic(): Record<string, number>;
  report(scheduled: number): { scheduled: SlotSummary; serial: SlotSummary };
} {
  assert(Number.isInteger(count) && count >= 2 && count <= 24);
  // One live slot. Keep bounded durations, never actions, positions or requests.
  const spans: Span[] = [];
  const counts = Object.fromEntries([...faults, ...database.values()].map((key) => [key, 0]));
  let start: number | undefined;
  let winner: number | undefined;
  let invalid = false;
  type Attempt = { proposed: boolean; prepared: boolean; early: boolean };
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
      const token: Attempt = { proposed: false, prepared: false, early: false };
      // Observe both streams in their originating cast. Charge only work
      // inside its own reservation, never a rival's.
      const stop = observeVerifier(
        (name) => {
          if (owner === token) return begin(name);
          if (name === "proposal-stream-finish") token.early = true;
          return () => {
            if (name === "recording-stream-proposal-only") token.proposed = true;
            if (name === "proposal-stream-prepare-only") token.prepared = true;
          };
        },
        () => {
          if (owner === token) invalidate();
        },
        () => context.getStore() === token,
      );
      try {
        return await context.run(token, work);
      } catch (error) {
        if (failure("/api/cast", error).status === 500) {
          const code = error instanceof Error && "code" in error ? error.code : undefined;
          const reason =
            typeof code === "string"
              ? database.get(code)
              : faults.find((name) => error instanceof Error && name === error.message);
          const key = reason ?? "other";
          counts[key] = (counts[key] ?? 0) + 1;
        }
        throw error;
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
        if (!owner?.proposed || !owner.prepared || owner.early) invalidate();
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
    diagnostic() {
      return {
        reserved: spans.length + Number(start !== undefined),
        retained: spans.length + Number(winner !== undefined),
        acknowledged: spans.length,
        ...counts,
      };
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
