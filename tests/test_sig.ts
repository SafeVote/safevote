// The tests of the signature library SafeVote/Sig. They put three questions to the compiled
// Lean code through its driver, tests/sig/SigDriver.lean:
//
//   1. Does it give the published answer to every published case under tests/sig/vectors?
//   2. Does it give the known answer to the cases that matter for a type made of parts?
//   3. Does it agree with Node on signatures that Node makes and a seeded fuzzer then edits?
//
// Node is the second opinion wherever it has the algorithm. Where it has not, the published
// cases still run and the test says in its last lines what did not.
//
//   node tests/test_sig.ts                      every vector and 200 fuzz cases per target
//   node tests/test_sig.ts --cases 100000       the long campaign
//   node tests/test_sig.ts --only ml-dsa,sha3 --seed 7 --list
//   node tests/test_sig.ts --without slh-dsa    as on a Node that has no SLH-DSA
//   node tests/test_sig.ts --time               the time of one verification of each type
//
// A seed fixes every choice of the fuzzer. It does not fix the keys and signatures, which
// Node draws afresh, so a failure prints its whole request and can be put to the driver again.
import { parseArgs } from "node:util";
import { rngFor } from "./fuzz/prng.ts";
import { ask, vectorFile, type Case, type Suite, type Target } from "./sig/harness.ts";
import { composite } from "./sig/composite.ts";
import { ecdsa } from "./sig/ecdsa.ts";
import { ed25519 } from "./sig/ed25519.ts";
import { hashes } from "./sig/hashes.ts";
import { mlDsa } from "./sig/ml_dsa.ts";
import { slhDsa } from "./sig/slh_dsa.ts";

const suites: readonly Suite[] = [hashes, mlDsa, ecdsa, ed25519, slhDsa, composite];

const { values } = parseArgs({
  options: {
    cases: { type: "string", default: "200" },
    seed: { type: "string", default: "1" },
    only: { type: "string", default: "" },
    without: { type: "string", default: "" },
    list: { type: "boolean", default: false },
    time: { type: "boolean", default: false },
  },
});
const cases = Number(values.cases);
const seed = Number(values.seed);
const names = (list: string): string[] => list.split(",").filter((name) => name !== "");
const only = names(values.only);
const without = names(values.without);
if (!Number.isSafeInteger(cases) || cases < 0 || !Number.isSafeInteger(seed) || seed < 0)
  throw Error("usage: node tests/test_sig.ts [--cases N] [--seed N] [--only a,b] [--without a,b]");

const targets = suites.flatMap((suite) => suite.targets);
const chosen = targets.filter(
  (target) => only.length === 0 || only.some((prefix) => target.name.startsWith(prefix)),
);
const failures: string[] = [];
const notices: string[] = [];
const count = (n: number): string => n.toLocaleString("en-US");
const brief = (answer: string): string =>
  answer.length > 24 ? `${answer.slice(0, 24)}… (${answer.length} characters)` : answer;

function fail(message: string): void {
  failures.push(message);
  if (failures.length <= 20) console.error(`FAILED ${message}`);
}

/** Why Node is not asked about a target, or undefined if it is. Each reason is said once. */
const reasons = new Map<Target, string | undefined>();
function lacking(target: Target): string | undefined {
  if (!reasons.has(target)) {
    const reason = without.some((prefix) => target.name.startsWith(prefix))
      ? "left out by --without"
      : target.unavailable();
    reasons.set(target, reason);
    if (reason !== undefined) notices.push(`${target.name}: ${reason}`);
  }
  return reasons.get(target);
}

const targetOf = (words: readonly string[]): Target | undefined =>
  targets.find((target) => target.claims(words));

/** Node's answer to a request, where a target claims it and Node has the algorithm. */
function second(words: readonly string[]): string | undefined {
  const target = targetOf(words);
  return target === undefined || lacking(target) !== undefined ? undefined : target.node(words);
}

/** Question 1: the published cases. */
async function published(): Promise<void> {
  const files = new Set(
    suites.filter((suite) => suite.targets.some((t) => chosen.includes(t))).flatMap((s) => s.files),
  );
  for (const file of files) {
    const all = vectorFile(file);
    const unclaimed = all.filter((line) => targetOf(line.words) === undefined);
    if (unclaimed.length > 0) fail(`${file}: ${unclaimed.length} cases belong to no target`);
    const lines = all.filter((line) => chosen.some((target) => target.claims(line.words)));
    const answers = await ask(lines.map((line) => line.words.join(" ")));
    let either = 0;
    let withNode = 0;
    for (const [index, line] of lines.entries()) {
      const lean = answers[index] ?? "";
      if (line.expected === "?") either++;
      else if (lean !== line.expected)
        fail(
          `${file}: Lean says ${brief(lean)}, the source ${brief(line.expected)}: ${line.source}`,
        );
      const node = second(line.words);
      if (node === undefined) continue;
      withNode++;
      if (node !== lean)
        fail(`${file}: Lean says ${brief(lean)}, Node ${brief(node)}: ${line.source}`);
    }
    console.log(
      `${file}: ${count(lines.length - either)} published answers` +
        (either > 0 ? `, ${count(either)} cases the source leaves open` : "") +
        `, Node asked about ${count(withNode)}`,
    );
  }
}

/** Question 2: the cases with known answers. Node makes their signatures. */
async function known(): Promise<void> {
  for (const target of chosen) {
    if (lacking(target) !== undefined) continue;
    const list = target.known(rngFor(seed, "known", target.name));
    if (list.length === 0) continue;
    const answers = await ask(list.map((item) => item.request));
    for (const [index, item] of list.entries()) {
      const lean = answers[index] ?? "";
      const node = second(item.request.split(" "));
      if (lean !== item.expected)
        fail(`${target.name}: ${item.note}: Lean says ${lean}, known is ${item.expected}`);
      if (node !== undefined && node !== item.expected)
        fail(`${target.name}: ${item.note}: Node says ${node}, known is ${item.expected}`);
      if (values.list)
        console.log(`  ${item.expected === "1" ? "accepted" : "refused "}  ${item.note}`);
    }
    console.log(`${target.name}: ${count(list.length)} cases with known answers`);
  }
}

/** The answers to one batch of a campaign, counted by the kind of the case. */
async function settle(
  target: Target,
  batch: readonly Case[],
  kinds: Map<string, { accepted: number; refused: number }>,
): Promise<void> {
  const answers = await ask(batch.map((item) => item.request));
  for (const [index, item] of batch.entries()) {
    const lean = answers[index] ?? "";
    if (lean !== item.expected)
      fail(
        `${target.name}: ${item.note}: Lean says ${brief(lean)}, Node ${brief(item.expected)}\n${item.request}`,
      );
    const kind = kinds.get(item.note) ?? { accepted: 0, refused: 0 };
    if (item.expected === "0") kind.refused++;
    else kind.accepted++;
    kinds.set(item.note, kind);
  }
}

/** Question 3: the differential fuzzer. */
async function campaign(target: Target): Promise<void> {
  const rng = rngFor(seed, "fuzz", target.name);
  const kinds = new Map<string, { accepted: number; refused: number }>();
  const started = performance.now();
  const before = failures.length;
  const flights: Promise<void>[] = [];
  for (let done = 0; done < cases; done += 256) {
    const batch = Array.from({ length: Math.min(256, cases - done) }, () =>
      target.fuzz(rng, cases),
    );
    flights.push(settle(target, batch, kinds));
    if (flights.length === 3) await flights.shift();
  }
  await Promise.all(flights);
  const all = [...kinds.entries()];
  const accepted = all.reduce((sum, [, kind]) => sum + kind.accepted, 0);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const verdicts =
    target.sample === undefined
      ? ""
      : `${count(accepted)} accepted and ${count(cases - accepted)} refused by both, `;
  console.log(
    `${target.name}: ${count(cases)} cases in ${seconds} s, ${verdicts}` +
      `${count(failures.length - before)} differences`,
  );
  if (values.list)
    for (const [note, kind] of all.toSorted(([a], [b]) => a.localeCompare(b)))
      console.log(`  ${note}: ${count(kind.accepted)} accepted, ${count(kind.refused)} refused`);
  for (const remark of target.remarks?.() ?? []) console.log(`  ${remark}`);
}

/** The time of one verification in the compiled Lean code, on one core. */
async function timed(target: Target): Promise<void> {
  if (target.sample === undefined) return;
  const sample = target.sample(rngFor(seed, "time", target.name));
  const once = async (repeats: number): Promise<number> => {
    const [answer = ""] = await ask([`time ${repeats} ${sample}`]);
    const [nanoseconds = "", accepted = ""] = answer.split(" ");
    if (Number(accepted) !== repeats) fail(`${target.name}: the timed signature was refused`);
    return Number(nanoseconds);
  };
  const repeats = Math.min(2000, Math.max(5, Math.round(1e9 / (await once(3)))));
  const milliseconds = (await once(repeats)) / 1e6;
  console.log(
    `${target.name}: ${milliseconds.toFixed(2)} ms for one verification (mean of ${repeats}), ` +
      `${((milliseconds * 50000) / 1000).toFixed(0)} s for 50,000 on one core`,
  );
}

console.log(`Node ${process.version} with OpenSSL ${process.versions.openssl}, seed ${seed}`);
await published();
await known();
for (const target of chosen) if (cases > 0 && lacking(target) === undefined) await campaign(target);
if (values.time)
  for (const target of chosen) if (lacking(target) === undefined) await timed(target);
for (const notice of notices)
  console.log(
    `NOT COMPARED WITH NODE ${notice}. Its published cases ran; its known cases and its fuzz campaign did not.`,
  );
if (failures.length > 0) {
  console.error(`${count(failures.length)} failures`);
  process.exitCode = 1;
} else if (notices.length > 0)
  console.log("Lean gives every published answer. Node was not asked about the targets above.");
else console.log("Lean gives every published answer, every known answer and agrees with Node.");
