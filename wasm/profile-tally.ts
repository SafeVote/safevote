// Local samples only. No remote debugging listener, user-supplied evidence,
// persistent profiler trace or production counters.
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { tallyFixture } from "../tests/tally-fixture.ts";
import { createFormat2 } from "./format2.ts";

const path = process.argv[2];
assert(path);
const binary = Uint8Array.from(readFileSync(path));
const verifier = await createFormat2(binary);
const directory = process.argv[3];
const { pin, election, valid } =
  directory === undefined
    ? tallyFixture()
    : {
        pin: readFileSync(join(directory, "definition.bin")).toString("hex"),
        election: readFileSync(join(directory, "election.bin")).toString("hex"),
        valid: readFileSync(join(directory, "evidence.bin")),
      };
const nativeStart = performance.now();
const native = runPublicVerifier(
  ".lake/build/bin/safevote",
  ["verify-tally", "test", pin, election],
  valid,
);
const nativeMs = Math.round(performance.now() - nativeStart);
assert.equal(native.status, 0);
assert.equal(native.stdout.at(-1), 10);
const expected = Uint8Array.from(native.stdout.subarray(0, -1));
if (directory !== undefined) {
  assert.deepEqual(expected, Uint8Array.from(readFileSync(join(directory, "report.json"))));
  assert.equal(valid.readUInt32BE(20), Number(process.argv[4]));
}
console.log(
  "Public packet bytes",
  valid.length,
  "signed ballots",
  valid.readUInt32BE(20),
  "native CLI ms (with startup)",
  nativeMs,
);
const run = () =>
  verifier.verifyTally("test", Buffer.from(pin, "hex"), Buffer.from(election, "hex"), valid);
assert.deepEqual(run(), expected);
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
    names.set(node.id, node.callFrame.functionName);
    for (const child of node.children ?? []) parents.set(child, node.id);
  }
  const samples = profile.samples ?? [];
  const counts = new Map<string, number>();
  for (const sample of samples) {
    const seen = new Set<string>();
    for (let id: number | undefined = sample; id !== undefined; id = parents.get(id)) {
      const name = names.get(id);
      if (name) seen.add(name);
    }
    for (const name of seen) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  assert(samples.length > 0 && [...counts.keys()].some((name) => name.includes("TallyReport")));
  console.log(
    "SVT1 fixture matched native Lean. Sampled ms",
    Math.round(elapsed),
    "samples",
    samples.length,
  );
  console.log("Inclusive stack samples (%), nested rows overlap");
  for (const [name, n] of [...counts].toSorted((a, b) => b[1] - a[1]).slice(0, 50))
    console.log(((100 * n) / samples.length).toFixed(1), name);
} finally {
  session.disconnect();
}
