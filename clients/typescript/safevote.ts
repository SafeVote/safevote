import { spawnSync } from "node:child_process";

/** One offline call to the host executable. Domain errors are JSON with ok=false. */
export function evaluate(executable: string, request: Uint8Array): Uint8Array {
  const result = spawnSync(executable, [], { input: request, maxBuffer: 1048576 });
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`SafeVote process terminated (${result.signal ?? result.status})`);
  }
  if (!result.stdout.length) throw new Error("SafeVote returned no response");
  return result.stdout;
}
