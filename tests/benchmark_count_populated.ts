// Time signed count verification on a poll with turnout. Fixture preparation
// includes checking the turnout, contest totals and guardian opening proofs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { proposeCount } from "../remote/format2/close.ts";
import { withCountStream } from "../remote/format2/count-stream.ts";
import { groupedCountFixture } from "./grouped-count-fixture.ts";
import { item } from "./helpers.ts";
import { populatedCountFixture } from "./populated-count-fixture.ts";

const args = process.argv.slice(2);
const grouped = args[0] === "--grouped";
if (args.length > 1 || (!grouped && args.some((arg) => arg !== "1" && arg !== "8")))
  throw Error("Usage: node tests/benchmark_count_populated.ts [1|8|--grouped]");
const sizes = grouped ? [1, 2] : args.length ? [Number(args[0])] : [1, 8];

function milliseconds(start: number) {
  return Math.round((performance.now() - start) * 1000) / 1000;
}

for (const contests of sizes) {
  const start = performance.now();
  const fixture = grouped
    ? await groupedCountFixture(contests === 1 ? "tally" : "districts")
    : await populatedCountFixture(contests);
  const { counted, pins, closed, rows, statements, checkpoint } = fixture;
  const fixtureMs = milliseconds(start);
  assert.equal(counted, grouped ? 2 : 1);
  assert.equal(rows.length, contests);
  assert.equal(statements.length, contests);

  const streamStart = performance.now();
  await withCountStream(pins, closed, async (accept) => {
    for (const [index, row] of rows.entries())
      assert.deepEqual(await accept(row), item(statements, index));
  });
  const streamMs = milliseconds(streamStart);
  const proposalStart = performance.now();
  assert.deepEqual(await proposeCount(pins, closed, rows), checkpoint);
  const proposalMs = milliseconds(proposalStart);

  console.log(
    JSON.stringify({
      contests,
      countedBallots: counted,
      ...("groupBallots" in fixture && { groupBallots: fixture.groupBallots }),
      closedBytes: closed.length,
      framedRowBytes: rows.reduce((sum, row) => sum + 8 + row.entry.length + row.body.length, 0),
      checkpointSha256: createHash("sha256").update(checkpoint).digest("hex"),
      fixtureMs,
      streamMs,
      proposalMs,
    }),
  );
}
