// Local load benchmarks only. Observe the verifier without replacing it.
// Keep only fixed labels and elapsed times, never command arguments or output.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { fileURLToPath } from "node:url";

const spawned = channel("tracing:child_process.spawn:start");
const verifier = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
const replays = new Set(["verify-window", "verify-admissions", "verify-admission-prefix"]);
const commands = new Set([
  ...replays,
  "propose-recording",
  "prepare-checkpoint",
  "verify-checkpoint-part",
  "finish-checkpoint",
]);
const operations = [...commands, "recording-stream-proposal", "recording-stream-confirm"];

// Order for a fresh admission after its reservation. The service proposal
// precedes this boundary. Both part checks must run before final assembly.
export const afterReserve = [
  "propose-recording",
  "prepare-checkpoint",
  "intake",
  "verify-checkpoint-part",
  "witness",
  "verify-checkpoint-part",
  "finish-checkpoint",
  "recording-stream-confirm",
] as const;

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

// One process waits for the independent signer between exchanges. Time only
// spawn to the first line ending, then stdin finish to close. The proposal
// can span several chunks. Leave framing, validation and note writes in other.
function observeStream(
  child: ChildProcess,
  begin: (name: string) => () => void,
  invalidate: () => void,
) {
  const proposed = begin("recording-stream-proposal");
  let ready = false;
  let confirmed: (() => void) | undefined;
  // Diagnostics fires before Node has attached the pipes.
  child.once("spawn", () => {
    const { stdin, stdout } = child;
    if (!stdin || !stdout) return invalidate();
    function chunk(data: unknown) {
      if (!Buffer.isBuffer(data)) return invalidate();
      if (data.at(-1) !== 10) return;
      stdout?.off("data", chunk);
      ready = true;
      proposed();
    }
    stdout.on("data", chunk);
    stdin.once("finish", () => {
      if (!ready) return invalidate();
      confirmed = begin("recording-stream-confirm");
    });
  });
  child.once("close", (code) => {
    if (code !== 0 || !confirmed) return invalidate();
    confirmed();
  });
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
    if (child.spawnfile !== verifier || !name) return invalidate();
    if (name === "recording-stream") return observeStream(child, begin, invalidate);
    if (!commands.has(name)) return invalidate();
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
    const order: string[] = [];
    let active = false,
      invalid = false,
      measured = 0;
    const begin = (name: string) => {
      if (active) invalid = true;
      if (!replays.has(name)) order.push(name);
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
      // Totals alone would miss one cast borrowing another's checks or
      // a key being used before the independent proposal was verified.
      assert.deepEqual(
        order,
        ["recording-stream-proposal", ...afterReserve],
        "Missing or out-of-order admission stage",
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
