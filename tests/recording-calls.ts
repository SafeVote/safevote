// Observe real verifier processes without replacing spawn or reading ballots.
// Narrow subscriptions to one operation, or to its independent signer callback.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { fileURLToPath } from "node:url";
import type { Pins } from "../remote/format2/recording.ts";

const verifier = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
const spawned = channel("tracing:child_process.spawn:start");
const operations = new Set([
  "recording-stream",
  "proposal-stream",
  "propose-recording",
  "check-recording",
  "propose-reissue",
  "check-reissue",
  "verify-admission-prefix",
]);

export async function expectRecordingCalls<T>(
  pins: Pins,
  expected: readonly string[],
  work: () => Promise<T>,
): Promise<T> {
  const calls: ChildProcess[] = [];
  function observe(event: unknown) {
    if (
      event &&
      typeof event === "object" &&
      "process" in event &&
      event.process instanceof ChildProcess &&
      operations.has(event.process.spawnargs[1] ?? "")
    )
      calls.push(event.process);
  }
  spawned.subscribe(observe);
  try {
    const result = await work();
    assert.deepEqual(
      calls.map((child) => child.spawnargs),
      expected.map((op) => [verifier, op, "test", pins.definition, pins.election]),
    );
    for (const child of calls) assert.equal(child.exitCode, 0);
    return result;
  } finally {
    spawned.unsubscribe(observe);
  }
}
