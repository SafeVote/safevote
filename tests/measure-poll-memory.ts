// Test harness only. The driver and supervisor share the host monotonic clock.
// A memory.current read measures the entire poll cgroup, including rival casts.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { fieldsOf, item, itemsOf } from "./helpers.ts";

export const maxSlotSamples = 8192;
export const monotonicMs = (): number => Number(process.hrtime.bigint()) / 1e6;
export type MemoryRead = { from: number; to: number; bytes: number };
export type JournalWindow = { reserve: number; confirm: number; winner: number; ack: number };
const phases = [
  "outsideReservation",
  "waitingForNote",
  "confirmationToWinner",
  "winnerToAck",
  "crossedBoundary",
] as const;
type Summary = Record<
  string,
  { samples: number; minBytes: number | null; maxBytes: number | null }
>;

export function collectSlotMemory(reads: MemoryRead[], read: () => number): void {
  assert(reads.length < maxSlotSamples, "Too many scheduled memory samples");
  const from = monotonicMs();
  const bytes = read();
  reads.push({ from, to: monotonicMs(), bytes });
}

export function slotMemory(raw: unknown, windows: readonly JournalWindow[]): Summary {
  const reads = itemsOf(raw);
  assert(reads.length > 0 && reads.length <= maxSlotSamples);
  // Transitions can share a timestamp. Apply all of them before assigning
  // a read starting exactly there. A straddling read has ambiguous timing.
  // Both proposals have verified at reserve. The recorder holds its checked
  // history until the confirmed note is flushed to its stdin. Other arrivals
  // can run in every phase, even outside an occupied reservation.
  const changes = windows.flatMap(({ reserve, confirm, winner, ack }) => [
    { at: reserve, phase: "waitingForNote" },
    { at: confirm, phase: "confirmationToWinner" },
    { at: winner, phase: "winnerToAck" },
    { at: ack, phase: "outsideReservation" },
  ]);
  const summary: Summary = Object.fromEntries(
    phases.map((key) => [key, { samples: 0, minBytes: null, maxBytes: null }]),
  );
  let previous = 0,
    index = 0,
    phase = "outsideReservation";
  for (const rawRead of reads) {
    const { from, to, bytes } = fieldsOf(rawRead);
    assert(typeof from === "number" && Number.isFinite(from) && from >= previous);
    assert(typeof to === "number" && Number.isFinite(to) && to >= from);
    assert(typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0);
    previous = to;
    while (index < changes.length && item(changes, index).at <= from)
      phase = item(changes, index++).phase;
    const next = changes[index];
    const row = summary[next && next.at <= to ? "crossedBoundary" : phase];
    assert(row);
    row.samples++;
    row.minBytes = Math.min(row.minBytes ?? bytes, bytes);
    row.maxBytes = Math.max(row.maxBytes ?? bytes, bytes);
  }
  return summary;
}

export function checkSlotMemory(raw: unknown, peak: number): void {
  const rows = fieldsOf(raw);
  assert.equal(Object.keys(rows).length, phases.length);
  let total = 0;
  for (const key of phases) {
    const row = fieldsOf(rows[key]);
    assert.equal(Object.keys(row).length, 3);
    const { samples, minBytes, maxBytes } = row;
    assert(typeof samples === "number" && Number.isSafeInteger(samples) && samples >= 0);
    if (key === "outsideReservation" || key === "waitingForNote") assert(samples > 0, key);
    if (samples) {
      assert(typeof minBytes === "number" && Number.isSafeInteger(minBytes) && minBytes > 0);
      assert(
        typeof maxBytes === "number" &&
          Number.isSafeInteger(maxBytes) &&
          minBytes <= maxBytes &&
          maxBytes <= peak,
      );
      if (samples === 1) assert.equal(minBytes, maxBytes);
    } else assert(minBytes === null && maxBytes === null);
    total += samples;
  }
  assert(total <= maxSlotSamples);
}

// One snapshot per sample. Summing separate per-child high-water marks
// would report processes that may never have been resident together.
export async function sampleProcessMemory(
  pid: number,
  postgres: number | undefined,
  devices: boolean,
): Promise<{
  poll: { bytes: number; processes: number };
  database: { bytes: number; processes: number } | undefined;
  combined: number;
}> {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,rss="]);
  const children = new Map<number, number[]>();
  const rss = new Map<number, number>();
  for (const line of stdout.trim().split("\n")) {
    const [id, parent, kib] = line.trim().split(/\s+/).map(Number);
    if (!id || parent === undefined || kib === undefined) continue;
    children.set(parent, [...(children.get(parent) ?? []), id]);
    rss.set(id, kib * 1024);
  }
  function tree(root: number) {
    const processes = [root];
    let bytes = 0;
    for (const id of processes) {
      bytes += rss.get(id) ?? 0;
      processes.push(...(children.get(id) ?? []));
    }
    assert(bytes > 0, "Process tree unavailable");
    return { bytes, processes: processes.length };
  }
  const poll = tree(pid);
  if (devices) assert(poll.processes >= 4, "Expected supervisor and three idle devices");
  const database = postgres ? tree(postgres) : undefined;
  return { poll, database, combined: poll.bytes + (database ? database.bytes : 0) };
}
