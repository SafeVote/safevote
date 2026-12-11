// Local load benchmarks only. Observe the verifier without replacing it.
// Keep only fixed labels and elapsed times, never command arguments or output.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { fileURLToPath } from "node:url";
import type { CustodyAction } from "../remote/format2/reservation-custody.ts";

const spawned = channel("tracing:child_process.spawn:start");
const verifier = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
const replays = new Set(["verify-window", "verify-admissions", "verify-admission-prefix"]);
const commands = new Set([
  ...replays,
  "prepare-checkpoint",
  "verify-checkpoint-part",
  "finish-checkpoint",
]);
const preparation = "proposal-stream-prepare-only";
const proposal = "recording-stream-proposal-only";
const operations = [
  ...commands,
  preparation,
  proposal,
  "proposal-overlap",
  "proposal-stream-finish",
  "recording-stream-confirm",
];

// The independent verifier gets the ballot only after reservation. Both
// part checks must run before final assembly.
export const afterReserve = [
  "proposal-stream-finish",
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

// Both streams wait between exchanges. Observe the first complete line,
// then the independent ballot dispatch or the recorder's note flush to close.
function observeStream(
  child: ChildProcess,
  independent: boolean,
  begin: (name: string) => () => void,
  invalidate: () => void,
) {
  const proposed = begin(independent ? preparation : proposal);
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
    if (independent) {
      // The transport sends the second frame with end(packet). Its finish
      // event can lag behind a reservation. Observe the call itself, passing
      // arguments straight through without inspecting or retaining them.
      stdin.end = new Proxy(stdin.end.bind(stdin), {
        apply(target, receiver, args): unknown {
          if (!ready || confirmed) invalidate();
          else confirmed = begin("proposal-stream-finish");
          return Reflect.apply(target, receiver, args);
        },
      });
    } else {
      stdin.once("finish", () => {
        if (!ready) return invalidate();
        confirmed = begin("recording-stream-confirm");
      });
    }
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
  proposalChild?: (child: ChildProcess) => void,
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
    if (name === "proposal-stream") proposalChild?.(child);
    if (name === "recording-stream" || name === "proposal-stream")
      return observeStream(child, name === "proposal-stream", begin, invalidate);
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

  observe(kind: CustodyAction["kind"]): void {
    if (kind === "reserve") this.current?.("reserve")();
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
    const active = new Set<string>();
    let invalid = false,
      measured = 0,
      overlap = 0,
      bothFrom = 0;
    const begin = (name: string) => {
      if (!replays.has(name)) order.push(name);
      const start = this.now();
      if (active.size) {
        if (active.size === 1 && active.has(preparation) && name === proposal) bothFrom = start;
        else invalid = true;
      }
      active.add(name);
      return () => {
        const end = this.now();
        if (active.size === 2) overlap = end - bothFrom;
        active.delete(name);
        if (name !== "reserve") {
          measured += end - start;
          add(row, name, end - start);
        }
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
      assert(
        !invalid && !active.size && measured - overlap <= wall,
        "Incomplete or overlapping admission stages",
      );
      // Totals alone would miss one cast borrowing another's checks or
      // a key being used before the independent proposal was verified.
      assert.deepEqual(
        order,
        [preparation, proposal, "reserve", ...afterReserve],
        "Missing or out-of-order admission stage",
      );
      // Partition the union, whichever child answered first. A nested
      // interval leaves zero exclusive time for one of the two children.
      for (const name of [preparation, proposal]) {
        const timing = row[name];
        assert(timing && timing.wallMs >= overlap);
        timing.wallMs -= overlap;
      }
      add(row, "proposal-overlap", overlap);
      add(row, "cast", wall);
      add(row, "other", wall - (measured - overlap));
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
