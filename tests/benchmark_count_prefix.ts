// Opt in with node tests/benchmark_count_prefix.ts. Measure native verification
// through the normal adapter, including process startup and wire transport.
// Restart traces include both the first check and its replay.
// It measures no storage, signing, witness or crash-recovery latency.
import assert from "node:assert/strict";
import { checkCountPrefix, proposeCount } from "../remote/format2/close.ts";
import { withCountStream } from "../remote/format2/count-stream.ts";
import { frame } from "../remote/format2/recording.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode } from "./reference/cbor.ts";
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

// Strip the signature list from each public fixture body independently of
// both native paths. The unsigned bytes include the predecessor fingerprint.
const statements = rows.map(({ body }) => {
  const limits = { depth: 16, size: 16 * 1024 * 1024 };
  const decoded = decode(limits, body);
  assert(decoded.ok);
  const value = decoded.value;
  assert(typeof value !== "bigint" && typeof value !== "string" && !(value instanceof Uint8Array));
  const statement = encode(limits, value.slice(0, -1));
  assert(statement.ok);
  return Buffer.from(statement.bytes);
});
const expected = statements.map((_, i) =>
  Buffer.concat(statements.slice(0, i + 1).map((bytes) => frame(bytes))),
);

async function stream(size: number) {
  const interrupted = Error("interrupt-after-first");
  const session = withCountStream(pins, closed, async (accept) => {
    for (let i = 0; i < size; i++) {
      assert.deepEqual(await accept(item(rows, i)), item(statements, i));
    }
    // Throw inside the callback to tear down this native process. A new
    // session must replay the retained first row before accepting the next.
    if (size < rows.length) throw interrupted;
  });
  if (size < rows.length) await assert.rejects(session, (error: unknown) => error === interrupted);
  else await session;
}

function scenario(name: string, prefixes: number[], sessions: number[] = []) {
  const samplesMs: number[] = [];
  return {
    name,
    prefixes,
    sessions,
    nativeCalls: prefixes.length + sessions.length + 1,
    rowChecks: [...prefixes, ...sessions].reduce((sum, size) => sum + size, rows.length),
    samplesMs,
  };
}
const runs = [
  scenario("proposal", []),
  scenario("prefixesThenProposal", [1, 2]),
  scenario("restartAfterFirstThenProposal", [1, 1, 2]),
  scenario("streamThenProposal", [], [2]),
  scenario("restartStreamAfterFirstThenProposal", [], [1, 2]),
];

// Warm every operation once before rotating each scenario through every slot.
assert.deepEqual(await checkCountPrefix(pins, closed, rows), item(expected, -1));
await stream(rows.length);
assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);
for (let round = 0; round < runs.length; round++) {
  for (const run of [...runs.slice(round), ...runs.slice(0, round)]) {
    const start = performance.now();
    for (const size of run.prefixes) {
      const result = await checkCountPrefix(pins, closed, rows.slice(0, size));
      assert.deepEqual(result, item(expected, size - 1));
    }
    for (const size of run.sessions) await stream(size);
    assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);
    run.samplesMs.push(Math.round(performance.now() - start));
  }
}

function median(samples: number[]) {
  assert.equal(samples.length, runs.length);
  const sorted = samples.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? item(sorted, mid) : (item(sorted, mid - 1) + item(sorted, mid)) / 2;
}

// No restart in these estimates. Each path includes the full proposal.
const analyticalOnly = [28, 100, 256].map((contests) => {
  const prefixRowChecks = (contests * (contests + 1)) / 2;
  return {
    contests,
    proposalRowChecks: contests,
    prefixesThenProposal: { rowChecks: prefixRowChecks + contests, nativeCalls: contests + 1 },
    streamThenProposal: { rowChecks: 2 * contests, nativeCalls: 2 },
  };
});
console.log(
  JSON.stringify({
    fixture: "districts.txt",
    contests: rows.length,
    timed: runs.map(({ name, prefixes, sessions, nativeCalls, rowChecks, samplesMs }) => ({
      name,
      prefixes,
      sessions,
      nativeCalls,
      rowChecks,
      samplesMs,
      medianMs: median(samplesMs),
    })),
    analyticalOnly,
  }),
);
