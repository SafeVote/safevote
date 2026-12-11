// Development-only observation of the independent journal shared by the two
// primary stores. Only a successful journal write advances a timing boundary.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { type ChildReport, type PreparationMode } from "./measure-proposal-child.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterReserve as stages, observeVerifier } from "./measure-poll-profile.ts";
import { monotonicMs, slotMemory, type JournalWindow } from "./measure-poll-memory.ts";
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
  ["P0001", "postgres-exception"],
  ["ERR_SQLITE_ERROR", "sqlite"],
]);

const reasons = [...faults, ...database.values()];
const phases = [
  "before-reserve",
  "before-reserve-saw-winner",
  "reserved",
  "retained",
  "acknowledged",
] as const;
type FaultPhase = (typeof phases)[number];

export function admissionDiagnostic(value: unknown): string {
  const counters = fieldsOf(value);
  const safe: Record<string, number> = {};
  for (const name of ["reserved", "retained", "acknowledged", ...reasons]) {
    const n = counters[name];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw Error("Invalid counters");
    if (n) safe[name] = n;
  }
  // Emit only enumerated reason/phase pairs, even when the IPC object has
  // additional keys. Each internal failure belongs to exactly one bucket.
  for (const reason of reasons) {
    let total = 0;
    for (const phase of phases) {
      const key = reason + "/" + phase;
      const n = Object.hasOwn(counters, key) ? counters[key] : 0;
      if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
        throw Error("Invalid counters");
      total += n;
      if (n) safe[key] = n;
    }
    if (total !== counters[reason]) throw Error("Invalid counters");
  }
  return "Scheduled admission totals " + JSON.stringify(safe);
}

type Span = JournalWindow & {
  child?: { rss: number; wait: number };
  pending: number;
  toWinner: number;
  durations: number[];
};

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
  now: () => number = monotonicMs,
  probe?: { mode: PreparationMode; rss: (child: ChildProcess) => number },
): {
  cast<T>(work: () => Promise<T>): Promise<T>;
  sign<T>(role: "intake" | "witness", work: () => Promise<T>): Promise<T>;
  readCustody(pendingWinner: boolean): void;
  observe(kind: CustodyAction["kind"]): void;
  diagnostic(): Record<string, number>;
  report(
    scheduled: number,
    reads?: unknown,
  ): {
    scheduled: SlotSummary;
    serial: SlotSummary;
    memory?: ReturnType<typeof slotMemory>;
    proposalChild?: ChildReport;
  };
} {
  assert(Number.isInteger(count) && count >= 2 && count <= 24);
  // One live slot. Keep bounded durations, never actions, positions or requests.
  const spans: Span[] = [];
  const counts = Object.fromEntries(reasons.map((key) => [key, 0]));
  let start: number | undefined;
  let winner: number | undefined;
  let invalid = false;
  type Attempt = {
    child?: ChildProcess;
    readyAt?: number;
    wrongOrder?: boolean;
    faultPhase: FaultPhase;
    proposed: boolean;
    prepared: boolean;
    early: boolean;
  };
  const context = new AsyncLocalStorage<Attempt>();
  let owner: Attempt | undefined;
  let durations: number[] = [];
  let measuredChild: Span["child"];
  let active = false;
  let confirm: number | undefined;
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
    if (name === "recording-stream-confirm") confirm = at;
    return () => {
      active = false;
      durations.push(now() - at);
    };
  }
  return {
    async cast(work) {
      const token: Attempt = {
        proposed: false,
        prepared: false,
        early: false,
        faultPhase: "before-reserve",
      };
      // Observe both streams in their originating cast. Charge only work
      // inside its own reservation, never a rival's.
      const stop = observeVerifier(
        (name) => {
          if (owner === token) return begin(name);
          if (name === "proposal-stream-finish") token.early = true;
          return () => {
            if (name === "recording-stream-proposal-only") token.proposed = true;
            if (name === "proposal-stream-prepare-only") {
              token.prepared = true;
              token.readyAt = now();
            }
          };
        },
        () => {
          if (owner === token) invalidate();
        },
        () => context.getStore() === token,
        probe &&
          ((child) => {
            if (token.child || (probe.mode === "serial") !== token.proposed)
              token.wrongOrder = true;
            token.child = child;
          }),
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
          const bucket = key + "/" + token.faultPhase;
          counts[bucket] = (counts[bucket] ?? 0) + 1;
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
    readCustody(pendingWinner) {
      // This cast read the independent record. An overlapping cast merely
      // being in flight is insufficient to ascribe the observation to it.
      const token = context.getStore();
      if (pendingWinner && token?.faultPhase === "before-reserve")
        token.faultPhase = "before-reserve-saw-winner";
    },
    observe(kind) {
      const token = context.getStore();
      if (token) {
        if (kind === "reserve") token.faultPhase = "reserved";
        if (kind === "retain") token.faultPhase = "retained";
        if (kind === "acknowledge") token.faultPhase = "acknowledged";
      }
      if (kind === "checkpoint") return;
      const time = now();
      if (kind === "reserve" && start === undefined && spans.length < count) {
        start = time;
        owner = context.getStore();
        if (!owner?.proposed || !owner.prepared || owner.early) invalidate();
        if (probe) {
          // Both streams are verified here, the slot has the independent
          // reservation, and the signer has not received ballot bytes.
          try {
            assert(
              owner?.child &&
                owner.readyAt !== undefined &&
                !owner.wrongOrder &&
                !owner.early &&
                owner.prepared &&
                owner.proposed,
            );
            measuredChild = { rss: probe.rss(owner.child), wait: time - owner.readyAt };
          } catch {
            invalidate(); // Fail at report, never throw through a journal write.
          }
        }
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
        confirm !== undefined &&
        time >= winner
      ) {
        spans.push({
          ...(measuredChild && { child: measuredChild }),
          reserve: start,
          confirm,
          winner,
          ack: time,
          pending: time - start,
          toWinner: winner - start,
          durations,
        });
        measuredChild = undefined;
        durations = [];
        start = confirm = winner = undefined;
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
    report(scheduled, reads) {
      assert(!invalid && start === undefined && spans.length === count, "Incomplete slot timings");
      assert(Number.isInteger(scheduled) && scheduled > 0 && scheduled <= count);
      const offered = spans.slice(0, scheduled);
      const children =
        probe &&
        offered.map((span) => {
          assert(span.child);
          return span.child;
        });
      return {
        ...(probe &&
          children && {
            proposalChild: {
              mode: probe.mode,
              observations: children.length,
              minRssBytes: Math.min(...children.map((c) => c.rss)),
              maxRssBytes: Math.max(...children.map((c) => c.rss)),
              readyToReserveMs: round(children.reduce((sum, c) => sum + c.wait, 0)),
            },
          }),
        ...(reads !== undefined && { memory: slotMemory(reads, offered) }),
        scheduled: summary(offered),
        serial: summary(spans.slice(scheduled)),
      };
    },
  };
}
