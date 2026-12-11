// Linux benchmark only. Both arms run the same two native commands. Reading
// ready is the coordinator's first action after its own proposal verifies.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Witness } from "../remote/format2/coordinator.ts";
import { fieldsOf } from "./helpers.ts";

export type PreparationMode = "serial" | "parallel";
export function serialPreparation(original: Witness): Witness {
  const witness: Witness = (text) => original(text);
  witness.prepareBallot = (history) => {
    type Prepared = ReturnType<NonNullable<Witness["prepareBallot"]>>;
    let prepared: Prepared | undefined;
    function started() {
      assert(prepared);
      return prepared;
    }
    return {
      get ready() {
        assert(typeof original.prepareBallot === "function");
        return (prepared ??= original.prepareBallot(history)).ready;
      },
      active: () => started().active(),
      witness: (text) => started().witness(text),
      close: () => prepared?.close() ?? Promise.resolve(),
    };
  };
  return witness;
}

export function liveProposalRss(
  child: ChildProcess,
  read: (file: string) => string = (file) => readFileSync(file, "utf8"),
): number {
  const { pid } = child;
  assert(pid && !child.killed && child.exitCode === null && child.signalCode === null);
  const status = read(`/proc/${pid}/status`);
  assert.equal(Number(/^Pid:\s+(\d+)$/m.exec(status)?.[1]), pid);
  assert.equal(Number(/^PPid:\s+(\d+)$/m.exec(status)?.[1]), process.pid);
  const bytes = Number(/^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1]) * 1024;
  assert(Number.isSafeInteger(bytes) && bytes > 0, "Missing proposal process RSS");
  return bytes;
}

export interface ChildReport {
  mode: PreparationMode;
  observations: number;
  minRssBytes: number;
  maxRssBytes: number;
  readyToReserveMs: number;
}

export function checkChildReport(value: unknown, expected: number): void {
  const row = fieldsOf(value);
  assert.equal(Object.keys(row).length, 5);
  assert(row["mode"] === "serial" || row["mode"] === "parallel");
  assert(expected > 0 && row["observations"] === expected);
  const min = row["minRssBytes"],
    max = row["maxRssBytes"],
    wait = row["readyToReserveMs"];
  for (const bytes of [min, max])
    assert(
      typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0 && bytes % 1024 === 0,
    );
  assert(Number(min) <= Number(max) && (expected !== 1 || min === max));
  assert(typeof wait === "number" && Number.isFinite(wait) && wait >= 0);
}
