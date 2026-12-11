// Opt in with node tests/benchmark_count_prefix.ts. Measure native verification
// through the normal adapter, including process startup and wire transport.
// The restart trace repeats the retained first prefix in a fresh invocation.
// It measures no storage, signing, witness or crash-recovery latency.
import assert from "node:assert/strict";
import { checkCountPrefix, proposeCount } from "../remote/format2/close.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { readNote } from "./reference/log.ts";
import { frameElection } from "./tally-fixture.ts";

const fields = definitionLines("tests/fixtures/districts.txt");
const raw = (index: number) => item(fields, index);
const pins = { definition: raw(1).toString("hex"), election: raw(2).toString("hex") };
const closed = frameElection(raw, {
  canvass: 37,
  checkpoint: 37,
  end: [38, 40],
  bodies: [39, 41],
  first: [42],
  second: [43],
  counts: [],
});
const rows = [44, 46].map((i) => ({ entry: raw(i), body: raw(i + 1) }));
const checkpoint = Buffer.from(readNote(raw(58)).text);

// Warm both native operations and check every measured result against the
// witnessed checkpoint or the corresponding bytes of the full prefix.
const full = await checkCountPrefix(pins, closed, rows);
const first = full.subarray(0, 4 + full.readUInt32BE());
assert(first.length > 4 && first.length < full.length);
assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);

function scenario(name: string, prefixes: number[]) {
  const samplesMs: number[] = [];
  return {
    name,
    prefixes,
    nativeCalls: prefixes.length + 1,
    rowChecks: prefixes.reduce((sum, size) => sum + size, rows.length),
    samplesMs,
  };
}
const runs = [
  scenario("proposal", []),
  scenario("prefixesThenProposal", [1, 2]),
  scenario("restartAfterFirstThenProposal", [1, 1, 2]),
];
// Rotate which scenario runs first. Report raw samples without a timing gate.
for (let round = 0; round < runs.length; round++) {
  for (const run of [...runs.slice(round), ...runs.slice(0, round)]) {
    const start = performance.now();
    for (const size of run.prefixes) {
      const result = await checkCountPrefix(pins, closed, rows.slice(0, size));
      assert.deepEqual(result, size === 1 ? first : full);
    }
    assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);
    run.samplesMs.push(Math.round(performance.now() - start));
  }
}

// One prefix of each length 1..n plus the mandatory full proposal. Each
// additional restart after k acknowledged rows adds k checks for that prefix.
const analyticalOnly = [28, 100, 256].map((contests) => {
  const prefixRowChecks = (contests * (contests + 1)) / 2;
  return {
    contests,
    proposalRowChecks: contests,
    prefixRowChecks,
    totalRowChecks: prefixRowChecks + contests,
    nativeCalls: contests + 1,
  };
});
console.log(
  JSON.stringify({
    fixture: "districts.txt",
    contests: rows.length,
    timed: runs.map(({ name, prefixes, nativeCalls, rowChecks, samplesMs }) => ({
      name,
      prefixes,
      nativeCalls,
      rowChecks,
      samplesMs,
      medianMs: item(
        samplesMs.toSorted((a, b) => a - b),
        1,
      ),
    })),
    analyticalOnly,
  }),
);
