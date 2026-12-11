// Exact native Lean vs Lean/Wasm SVT1 dispositions, including refusal codes.
// node tests/fuzz_format2.ts --seeds 1,2,3 --cases 300
// node tests/fuzz_format2.ts --seed 3 --case 117
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { createFormat2, type Format2 } from "../wasm/format2.ts";
import { signedEntries, trial, type Trial } from "./fuzz-format2/corpus.ts";
import { parse } from "./helpers.ts";
import { treeHash } from "./reference/log.ts";

const { values } = parseArgs({
  options: {
    seed: { type: "string" },
    seeds: { type: "string" },
    case: { type: "string" },
    cases: { type: "string" },
  },
});
function number(text: string) {
  if (!/^\d{1,9}$/.test(text)) throw Error("Expected a nonnegative integer");
  return Number(text);
}
if (
  (values.seed !== undefined && values.seeds !== undefined) ||
  (values.case !== undefined && (values.cases !== undefined || values.seeds !== undefined))
)
  throw Error("Use --seeds N,M --cases K or --seed N --case I");
const seeds = (values.seeds ?? values.seed ?? "1").split(",").map(number);
const first = number(values.case ?? "0");
const count = values.case === undefined ? number(values.cases ?? "300") : 1;
assert(count > 0, "--cases must be positive");

// Known plaintext results and log boundaries from the library rehearsal and
// test_tally.ts. Hash the unedited signed entries, never the packet under test.
const group = (unit: string, ballots: number, totals: number[]) => ({
  cells: [{ unit, category: "voter" }],
  ballots,
  totals,
});
const contest = (id: string, ...groups: ReturnType<typeof group>[]) => ({
  id,
  unknown: [],
  groups,
});
const city = contest("city", group("ward", 1, [0, 1]), group("annex", 1, [1, 0]));
const library = contest("library", group("ward", 1, [1, 0]));

function expectedTally(
  scenario: string,
  canvassSize: number,
  size: number,
  counted: number,
  ...contests: ReturnType<typeof contest>[]
) {
  const entries = signedEntries(scenario);
  assert.equal(entries.length, size);
  return [
    scenario,
    {
      root: Buffer.from(treeHash(entries)).toString("hex"),
      size,
      canvassRoot: Buffer.from(treeHash(entries.slice(0, canvassSize))).toString("hex"),
      counted,
      votingUnknown: [],
      canvassUnknown: [],
      contests,
    },
  ] as const;
}

const tallies = new Map([
  expectedTally("library", 11, 13, 1, contest("city", group("ward", 1, [0, 1]))),
  expectedTally("tally", 12, 14, 2, contest("city", group("ward", 2, [1, 1]))),
  expectedTally("zero counted", 14, 16, 0, contest("city")),
  expectedTally("districts valid", 12, 15, 2, city, library),
  expectedTally("districts reordered", 12, 15, 2, library, city),
  expectedTally("districts alternateVoting", 12, 15, 2, city, library),
  expectedTally("districts freshWitness", 12, 15, 2, city, library),
]);

function check(verifier: Format2, t: Trial) {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-disposition", "test", t.pin, t.election],
    t.bytes,
    16 * 1024 * 1024 + 1,
  );
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  assert.equal(result.stderr.toString(), "");
  const output = result.stdout;
  assert.equal(output.at(-1), 10);
  const native = output.subarray(0, -1);
  const wasm = verifier.verifyDisposition(
    "test",
    Buffer.from(t.pin, "hex"),
    Buffer.from(t.election, "hex"),
    t.bytes,
  );
  const line = native.toString();
  if (values.case !== undefined) console.log(t.label, t.bytes.length, "bytes\n" + line);
  assert(native.equals(wasm), "native " + line + "\nWasm " + Buffer.from(wasm).toString());
  if (!Array.isArray(t.expected)) {
    assert.equal(result.status, 1, line);
    assert.match(line, /^refuse [a-z][a-z0-9.-]{0,127}$/);
    if (typeof t.expected !== "string") {
      assert(
        t.expected.oneOf.includes(line.slice("refuse ".length)),
        line + " does not match any demonstrated fault: " + t.expected.oneOf.join(", "),
      );
      assert.equal(line, "refuse " + t.expected.profileFirst, "local SVT1 fault priority");
    } else if (t.expected) assert.equal(line, "refuse " + t.expected);
    return line;
  }
  assert.equal(result.status, 0, line);
  assert(t.scenario);
  const tally = tallies.get(t.scenario);
  assert(tally, "missing expected tally for " + t.scenario);
  assert.equal(tally.counted, t.expected.filter((b) => b.counted).length);
  assert.deepEqual(parse(line), { ...tally, ballots: t.expected });
  return "accepted";
}

interface Outcome {
  answer: string;
  basis: "accepted" | "predicted" | "profile" | "alternatives" | "unpredicted";
}

async function run(lane: number, lanes: number, report: (result: Outcome) => void) {
  const verifier = await createFormat2(Uint8Array.from(readFileSync("build/wasm/format2.wasm")));
  for (const seed of seeds)
    for (let i = first + lane; i < first + count; i += lanes) {
      const t = trial(seed, i);
      try {
        const answer = check(verifier, t);
        const basis = Array.isArray(t.expected)
          ? "accepted"
          : typeof t.expected !== "string"
            ? "alternatives"
            : !t.expected
              ? "unpredicted"
              : t.profilePriority
                ? "profile"
                : "predicted";
        report({ answer, basis });
      } catch (cause) {
        throw Error(t.label + "\nnode tests/fuzz_format2.ts --seed " + seed + " --case " + i, {
          cause,
        });
      }
    }
}

const lanes = Math.min(4, count, availableParallelism());
if (parentPort) {
  const channel = parentPort;
  const lane: unknown = workerData;
  assert(typeof lane === "number");
  await run(lane, lanes, (answer) => channel.postMessage(answer, []));
} else {
  const tally = new Map<string, number>();
  const coverage = { accepted: 0, predicted: 0, profile: 0, alternatives: 0, unpredicted: 0 };
  const record = ({ answer, basis }: Outcome) => {
    coverage[basis]++;
    tally.set(answer, (tally.get(answer) ?? 0) + 1);
  };
  if (lanes === 1) await run(0, 1, record);
  else {
    const workers = Array.from(
      { length: lanes },
      (_, i) =>
        new Worker(new URL(import.meta.url), {
          argv: process.argv.slice(2),
          workerData: i,
        }),
    );
    try {
      await Promise.all(
        workers.map(async (worker) => {
          worker.on("message", record);
          assert.deepEqual(await once(worker, "exit"), [0]);
        }),
      );
    } finally {
      await Promise.all(workers.map((worker) => worker.terminate()));
    }
  }
  const total = [...tally.values()].reduce((x, y) => x + y, 0);
  assert.equal(total, seeds.length * count);
  console.log(
    "Native Lean and Lean/Wasm agreed on",
    total,
    "SVT1 cases for seeds",
    seeds.join(","),
  );
  console.log(
    "Refusals:",
    coverage.predicted,
    "predicted,",
    coverage.profile,
    "profile priority,",
    coverage.alternatives,
    "multiple faults,",
    coverage.unpredicted,
    "agreement only",
  );
  for (const [answer, n] of [...tally].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    console.log(n, answer);
}
