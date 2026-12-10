// A deterministic differential fuzzer for the two implementations of the
// witnessed Merkle log: SafeVote/Log in the Lean executable and tests/reference/log.ts.
// One integer seed fixes every key, every tree and every case. Both are given
// the same requests. A failure is a request they answer differently, or a reply
// they agree on that the generator of the case did not expect.
//
//   node tests/fuzz_log.ts                          seed 1, 2000 cases
//   node tests/fuzz_log.ts --seeds 1,2,3 --cases 5000
//   node tests/fuzz_log.ts --seed 3 --case 1741     one case again, in full
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { answer, canonical, type Reply } from "./log/answer.ts";
import { caseFor, type Case } from "./log/cases.ts";
import { leanExecutable, leanReplies } from "./log/lean.ts";
import { keyPool, type Pool } from "./log/sign.ts";

/** One request that failed: the implementations differ, or agree against the generator. */
interface Failure {
  readonly seed: number;
  readonly index: number;
  readonly kind: string;
  readonly label: string;
  readonly reason: "the implementations differ" | "the generator expected another reply";
  readonly lean: string;
  readonly typescript: string;
}

/** What a run counted. */
interface Tally {
  cases: number;
  requests: number;
  expected: number;
  readonly kinds: Map<string, number>;
  /** For each operation, how often each outcome was the agreed reply. */
  readonly outcomes: Map<string, Map<string, number>>;
  readonly failures: Failure[];
}

const clip = (text: string, length = 160): string =>
  text.length > length ? `${text.slice(0, length)}… (${text.length} characters)` : text;
const count = (table: Map<string, number>, key: string): void => {
  table.set(key, (table.get(key) ?? 0) + 1);
};
const operationOf = (request: unknown): string => {
  const name: unknown = Array.isArray(request) ? request[0] : undefined;
  return typeof name === "string" ? name : "not a request";
};

/** The outcome of an agreed reply: the code of a refusal, or whether a verifier accepted. */
function outcomeOf(reply: Reply): string {
  if (!reply.ok) return reply.error;
  const { result } = reply;
  if (typeof result === "object" && result !== null && "accept" in result)
    return result.accept === true ? "accept" : "refuse";
  return "ok";
}

/** Run the cases `from` to `to` of a seed against both implementations. */
async function compare(
  seed: number,
  from: number,
  to: number,
  pool: Pool,
  tally: Tally,
  show: boolean,
): Promise<void> {
  const cases: Case[] = [];
  for (let index = from; index < to; index++) cases.push(await caseFor(seed, index, pool));
  const probes = cases.flatMap((made, i) => made.probes.map((probe) => ({ made, i, probe })));
  const lean = await leanReplies(probes.map(({ probe }) => probe.request));
  for (const [at, { made, i, probe }] of probes.entries()) {
    const typescript = await answer(probe.request);
    const other = lean[at];
    if (other === undefined) throw Error("lean log: a reply is missing");
    const [mine, theirs] = [canonical(typescript), canonical(other)];
    const agreed = mine === theirs;
    const unexpected = agreed && probe.expect !== undefined && !probe.expect(typescript);
    tally.requests++;
    if (probe.expect !== undefined) tally.expected++;
    if (agreed) {
      const outcomes = tally.outcomes.get(operationOf(probe.request)) ?? new Map<string, number>();
      tally.outcomes.set(operationOf(probe.request), outcomes);
      count(outcomes, outcomeOf(typescript));
    }
    if (show) {
      console.log(`\n  ${probe.label}`);
      console.log(`    request:    ${clip(JSON.stringify(probe.request), 400)}`);
      console.log(`    lean:       ${clip(theirs, 400)}`);
      console.log(`    typescript: ${clip(mine, 400)}`);
      if (probe.expect !== undefined)
        console.log(`    the generator ${unexpected ? "expected another reply" : "expected this"}`);
    }
    if (!agreed || unexpected)
      tally.failures.push({
        seed,
        index: from + i,
        kind: made.kind,
        label: probe.label,
        reason: agreed ? "the generator expected another reply" : "the implementations differ",
        lean: theirs,
        typescript: mine,
      });
  }
  for (const made of cases) {
    tally.cases++;
    count(tally.kinds, made.kind);
  }
}

const sorted = (table: Map<string, number>): string =>
  [...table]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${key} ${value}`)
    .join(", ");

function report(tally: Tally, seconds: number): number {
  console.log(
    `${tally.cases} cases, ${tally.requests} requests, ${tally.expected} with a reply the generator expected, in ${seconds.toFixed(1)} s`,
  );
  console.log(`Cases by kind: ${sorted(tally.kinds)}`);
  console.log("Agreed replies by operation:");
  for (const [operation, outcomes] of [...tally.outcomes].toSorted(([a], [b]) => (a < b ? -1 : 1)))
    console.log(`  ${operation.padEnd(20)} ${sorted(outcomes)}`);
  if (tally.failures.length === 0) {
    console.log("No disagreement between the Lean and TypeScript implementations of the log.");
    return 0;
  }
  console.log(`\nFAILED: ${tally.failures.length} requests`);
  for (const failure of tally.failures.slice(0, 20)) {
    console.log(
      `\n  seed ${failure.seed} case ${failure.index} (${failure.kind}): ${failure.label}: ${failure.reason}`,
    );
    console.log(`    lean:       ${clip(failure.lean)}`);
    console.log(`    typescript: ${clip(failure.typescript)}`);
    console.log(`    again: node tests/fuzz_log.ts --seed ${failure.seed} --case ${failure.index}`);
  }
  if (tally.failures.length > 20) console.log(`\n  and ${tally.failures.length - 20} more`);
  return 1;
}

function wholeNumber(text: string, name: string): number {
  if (!/^[0-9]{1,15}$/.test(text)) throw Error(`--${name} takes a whole number`);
  return Number(text);
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: "1" },
      seeds: { type: "string" },
      cases: { type: "string", default: "2000" },
      case: { type: "string" },
    },
  });
  if (!existsSync(leanExecutable)) {
    console.error(`The Lean verifier is not built: ${leanExecutable} is missing. Run make build.`);
    return 2;
  }
  const seeds = (values.seeds ?? values.seed).split(",").map((seed) => wholeNumber(seed, "seeds"));
  const cases = wholeNumber(values.cases, "cases");
  const tally: Tally = {
    cases: 0,
    requests: 0,
    expected: 0,
    kinds: new Map(),
    outcomes: new Map(),
    failures: [],
  };
  const started = performance.now();
  for (const seed of seeds) {
    const pool = keyPool(seed);
    if (values.case !== undefined) {
      const index = wholeNumber(values.case, "case");
      console.log(`seed ${seed} case ${index}`);
      await compare(seed, index, index + 1, pool, tally, true);
      console.log("");
      continue;
    }
    // One Lean process answers a hundred cases.
    for (let from = 0; from < cases; from += 100)
      await compare(seed, from, Math.min(from + 100, cases), pool, tally, false);
  }
  return report(tally, (performance.now() - started) / 1000);
}

process.exit(await main());
