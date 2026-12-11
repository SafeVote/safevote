// The same parser and final-history accounting as both load drivers. No
// poll, database, timing threshold or fixture generation in this check.
import assert from "node:assert/strict";
import { countNewAdmissions, pollWorkload } from "./measure-poll.ts";

for (const count of [2, 3, 64]) assert.deepEqual(pollWorkload(["--new", String(count)]), { count });
assert.deepEqual(pollWorkload([]), { workers: 4, rounds: 8, rate: undefined });
assert.deepEqual(pollWorkload(["8", "3"]), { workers: 8, rounds: 3, rate: undefined });
assert.deepEqual(pollWorkload(["16", "1", "--rate", "100"]), { workers: 16, rounds: 1, rate: 100 });
for (const args of [
  ["--new"],
  ...["", "0", "1", "-2", "65", "02", "2.0", "2e1", "+4", " 4", "4 "].map((n) => ["--new", n]),
  ["--new", "4", "--rate", "1"],
  ["--new", "2", "3"],
  ["2", "3", "--new", "4"],
  ["--rate", "1", "--new", "2"],
  ["4", "1"], // More workers than requests in the original closed loop.
  ["17", "1", "--rate", "1"],
  ["2", "1", "--rate", "0"],
])
  assert.throws(() => pollWorkload(args), /Use --new/);

const opening = { size: 7, root: "ab".repeat(32) };
const trackers = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, "0"));
const latest = { size: opening.size + trackers.length, root: "cd".repeat(32) };
const ballots = trackers.map((tracker, i) => ({
  position: opening.size + i,
  revision: 1,
  tracker,
}));
const report = { ...latest, registrations: trackers.length, replacements: 0, ballots };
assert.equal(countNewAdmissions(report, opening, latest, trackers), 64);

for (const changed of [
  { registrations: 63 },
  { replacements: 1 },
  { size: latest.size - 1 },
  { root: opening.root },
  { ballots: ballots.slice(1) },
  { ballots: [...ballots, ballots[0]] },
  { ballots: ballots.toReversed() },
  ...[{ position: 7 }, { revision: 2 }, { tracker: trackers[0] }].map((edit) => ({
    ballots: ballots.map((row, i) => (i === 1 ? { ...row, ...edit } : row)),
  })),
])
  assert.throws(() => countNewAdmissions({ ...report, ...changed }, opening, latest, trackers));

// Agreement between the replay and the input cannot excuse a duplicate
// voter packet or a gap in the sequence of observed heads.
assert.throws(() =>
  countNewAdmissions(
    { ...report, ballots: ballots.with(1, { position: 8, revision: 1, tracker: "0".repeat(64) }) },
    opening,
    latest,
    trackers.with(1, "0".repeat(64)),
  ),
);
assert.throws(() =>
  countNewAdmissions(
    { ...report, size: latest.size + 1 },
    opening,
    { ...latest, size: latest.size + 1 },
    trackers,
  ),
);
console.log("Poll workload bounds and ordered admission accounting checked.");
