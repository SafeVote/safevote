// Local load benchmarks only. Observe each asynchronous Lean command
// from spawn through close without replacing execFile or reading its streams.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { fileURLToPath } from "node:url";

const spawned = channel("tracing:child_process.spawn:start");
const verifier = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
const operations = new Set([
  "verify-window",
  "verify-admissions",
  "verify-admission-prefix",
  "propose-recording",
  "check-recording",
  "prepare-checkpoint",
  "verify-checkpoint-part",
  "finish-checkpoint",
]);
type Timing = { calls: number; wallMs: number };
type Totals = Record<string, Timing>;

function add(totals: Totals, operation: string, ms: number) {
  const entry = (totals[operation] ??= { calls: 0, wallMs: 0 });
  entry.calls++;
  entry.wallMs += ms;
}

function summary(rows: readonly Totals[]) {
  const totals: Totals = {};
  // A cached check must remain comparable to a run that invoked the CLI.
  for (const name of operations) totals[name] = { calls: 0, wallMs: 0 };
  for (const row of rows) {
    for (const [name, timing] of Object.entries(row)) {
      const entry = (totals[name] ??= { calls: 0, wallMs: 0 });
      entry.calls += timing.calls;
      entry.wallMs += timing.wallMs;
    }
  }
  for (const time of Object.values(totals)) time.wallMs = Math.round(time.wallMs * 100) / 100;
  return totals;
}

export function observeVerifier(
  begin: (name: string) => () => void,
  invalidate: () => void,
  include: () => boolean = () => true,
): () => void {
  // Never throw from a diagnostics subscriber or let an argument become
  // a report key. Reject unknown or overlapping work at the cast boundary.
  const observe = (event: unknown) => {
    if (!include()) return;
    if (
      !event ||
      typeof event !== "object" ||
      !("process" in event) ||
      !(event.process instanceof ChildProcess)
    ) {
      invalidate();
      return;
    }
    const child = event.process;
    const name = child.spawnargs?.[1];
    if (child.spawnfile !== verifier || !name || !operations.has(name)) {
      invalidate();
      return;
    }
    child.once("close", begin(name));
  };
  spawned.subscribe(observe);
  return () => spawned.unsubscribe(observe);
}

export class AdmissionProfile {
  private readonly rows: Totals[] = [];
  private current?: (stage: string) => () => void;
  private readonly count: number;
  private readonly now: () => number;
  constructor(count: number, now: () => number = () => performance.now()) {
    this.count = count;
    this.now = now;
  }

  // Each callback includes its own synchronous signing-input process.
  async sign<T>(role: "intake" | "witness", work: () => Promise<T>): Promise<T> {
    const finish = this.current?.(role);
    try {
      return await work();
    } finally {
      finish?.();
    }
  }

  async cast<T>(work: () => Promise<T>): Promise<T> {
    // The controlled load begins with a refused corrupt ballot. Retain only
    // completed casts, and stop before the subsequent historical retries.
    if (this.rows.length === this.count) return work();
    assert(!this.current, "Profiling requires sequential casts");
    const row: Totals = {};
    let active = false,
      invalid = false,
      measured = 0;
    const begin = (name: string) => {
      if (active) invalid = true;
      active = true;
      const start = this.now();
      return () => {
        active = false;
        const ms = this.now() - start;
        measured += ms;
        add(row, name, ms);
      };
    };
    this.current = begin;
    const stop = observeVerifier(begin, () => {
      invalid = true;
    });
    try {
      const start = this.now();
      const value = await work();
      const wall = this.now() - start;
      assert(!invalid && !active && measured <= wall, "Incomplete or overlapping admission stages");
      assert(
        row["propose-recording"] &&
          row["check-recording"] &&
          row["intake"]?.calls === 1 &&
          row["witness"]?.calls === 1,
        "Missing admission stage",
      );
      add(row, "cast", wall);
      add(row, "other", wall - measured);
      this.rows.push(row);
      return value;
    } finally {
      stop();
      delete this.current;
    }
  }
  report(): { firstHalf: Totals; secondHalf: Totals } {
    assert.equal(this.rows.length, this.count);
    const middle = Math.floor(this.count / 2);
    return {
      firstHalf: summary(this.rows.slice(0, middle)),
      secondHalf: summary(this.rows.slice(middle)),
    };
  }
}
