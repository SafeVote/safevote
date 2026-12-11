// Only sample fixed, synthetic inputs. No listener or persistent inspector trace.
import assert from "node:assert/strict";
import { Session } from "node:inspector/promises";

export async function sample(
  run: () => Uint8Array,
  expected: Uint8Array,
  resolve: (name: string) => string = (name) => name,
): Promise<{ elapsed: number; samples: number; counts: Map<string, number> }> {
  const session = new Session();
  session.connect();
  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: 1000 });
    await session.post("Profiler.start");
    const start = performance.now();
    const result = run();
    const elapsed = performance.now() - start;
    const { profile } = await session.post("Profiler.stop");
    assert.deepEqual(result, expected);
    const parents = new Map<number, number>();
    const names = new Map<number, string>();
    for (const node of profile.nodes) {
      names.set(node.id, resolve(node.callFrame.functionName));
      for (const child of node.children ?? []) parents.set(child, node.id);
    }
    const samples = profile.samples ?? [];
    const counts = new Map<string, number>();
    for (const leaf of samples) {
      const seen = new Set<string>();
      for (let id: number | undefined = leaf; id !== undefined; id = parents.get(id)) {
        const name = names.get(id);
        if (name) seen.add(name);
      }
      for (const name of seen) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    assert(samples.length > 0);
    return { elapsed, samples: samples.length, counts };
  } finally {
    session.disconnect();
  }
}
