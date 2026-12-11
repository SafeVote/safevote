// Run node tests/benchmark_count_scale.ts for 1, 8, and 28 signed contests.
// Pass --smoke for one contest, or --100 and/or --256 for larger elections.
// Each JSON line describes a zero-turnout election. Fixture time includes
// setup, signing and the reference native proposal. Verification time covers
// the streamed rows and a fresh full proposal, with no storage or signing.
import assert from "node:assert/strict";
import { checkCountPrefix, proposeCount } from "../remote/format2/close.ts";
import { withCountStream } from "../remote/format2/count-stream.ts";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import { manyContestFixture } from "./many-contest-fixture.ts";

const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
if (
  args.some((arg) => !["--100", "--256", "--smoke"].includes(arg)) ||
  new Set(args).size !== args.length ||
  (smoke && args.length !== 1)
)
  throw Error("Usage: node tests/benchmark_count_scale.ts [--smoke | --100 [--256] | --256]");
const sizes = smoke
  ? [1]
  : args.length
    ? [100, 256].filter((n) => args.includes("--" + n))
    : [1, 8, 28];

function elapsed(start: number) {
  return Math.round((performance.now() - start) * 1000) / 1000;
}

for (const contests of sizes) {
  const setupStart = performance.now();
  const { pins, closed, rows, statements, checkpoint } = await manyContestFixture(contests);
  const fixtureAndSigningMs = elapsed(setupStart);
  assert.equal(rows.length, contests);
  assert.equal(statements.length, contests);
  const rowBytes = rows.reduce((sum, r) => sum + 8 + r.entry.length + r.body.length, 0);

  // Include launch, transport and byte comparison for each native call.
  const streamStart = performance.now();
  await withCountStream(pins, closed, async (accept) => {
    for (const [i, row] of rows.entries()) assert.deepEqual(await accept(row), item(statements, i));
  });
  const streamMs = elapsed(streamStart);
  const proposalStart = performance.now();
  assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);
  const proposalMs = elapsed(proposalStart);
  const streamThenProposal = {
    streamMs,
    proposalMs,
    totalMs: elapsed(streamStart),
    nativeCalls: 2,
    rowChecks: 2 * contests,
  };

  // Limit repeated verification to eight contests. The default runner never
  // builds or verifies every growing prefix for the larger elections.
  let prefixesThenProposal;
  if (contests === 8) {
    const framed = statements.map((statement) => frame(statement));
    const expected = framed.map((_, i) => Buffer.concat(framed.slice(0, i + 1)));
    const prefixStart = performance.now();
    for (let n = 1; n <= contests; n++)
      assert.deepEqual(
        await checkCountPrefix(pins, closed, rows.slice(0, n)),
        item(expected, n - 1),
      );
    const prefixesMs = elapsed(prefixStart);
    const proposeStart = performance.now();
    assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);
    prefixesThenProposal = {
      prefixesMs,
      proposalMs: elapsed(proposeStart),
      totalMs: elapsed(prefixStart),
      nativeCalls: contests + 1,
      rowChecks: (contests * (contests + 1)) / 2 + contests,
    };
  }
  console.log(
    JSON.stringify({
      contests,
      countedBallots: 0,
      closedBytes: closed.length,
      framedRowBytes: rowBytes,
      fixtureAndSigningMs,
      streamThenProposal,
      prefixesThenProposal,
    }),
  );
}
