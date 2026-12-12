// Run the baseline and candidate sequentially on the same public signature requests.
// A trial includes driver startup, hex parsing, every Sig.verify and output to EOF.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, release } from "node:os";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fieldsOf, listOf, parsed, textOf } from "./fuzz/read.ts";
import { rngFor } from "./fuzz/prng.ts";
import { composite, fixtureKey } from "./sig/composite.ts";
import { ascii, known, request, signedOf, type Case, type Signed } from "./sig/harness.ts";

const { values } = parseArgs({
  options: {
    baseline: { type: "string" },
    candidate: { type: "string" },
    pairs: { type: "string", default: "8" },
    cases: { type: "string", default: "48" },
    "save-corpus": { type: "string" },
    "load-corpus": { type: "string" },
  },
});

function positive(value: string, option: string): number {
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(n)) throw Error(`invalid --${option}`);
  return n;
}

const pairs = positive(values.pairs, "pairs");
const cases = positive(values.cases, "cases");
if (cases % 2 !== 0) throw Error("--cases must be even (one refusal per acceptance)");
const save = values["save-corpus"];
const load = values["load-corpus"];
if (save !== undefined && load !== undefined) throw Error("choose --save-corpus or --load-corpus");

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function driver(name: string, path?: string) {
  if (!path) throw Error(`missing --${name} executable`);
  return { name, path: resolve(path), sha256: sha256(readFileSync(path)) };
}
const baseline = driver("baseline", values.baseline);
const candidate = driver("candidate", values.candidate);

const alg = "mldsa65-ecdsa-p384-sha512";
const two = `composite:${alg}`;
const three = `composite-slh:${alg}:slh-dsa-sha2-192s`;

// Change one bit of one signature component, keeping the whole envelope well formed.
function mutation(type: string, index: number): [string, number] {
  const components: [string, number][] = [
    ["ML-DSA", 0],
    ["ECDSA", 3309],
  ];
  if (type === three) components.push(["SLH-DSA", 3309 + 96]);
  const component = components[index % components.length];
  if (component === undefined) throw Error("missing component");
  return component;
}

function refusal(signed: Signed, index: number): Case {
  const [part, offset] = mutation(signed.type, index);
  const sig = Uint8Array.from(signed.sig);
  const original = sig[offset];
  if (original === undefined) throw Error(`missing signature component ${part}`);
  sig[offset] = original ^ 1;
  return known(`changed ${part}`, false, { ...signed, sig });
}

function generate(type: string): Case[] {
  const rng = rngFor(5, type);
  const signer = fixtureKey(type === three);
  const rows: Case[] = [];
  for (let i = 0; i < cases / 2; i++) {
    const signed = signer.sign(rng.bytes(32), ascii("safevote/sig-05"));
    rows.push(known("valid", true, signed), refusal(signed, i));
  }
  return rows;
}

const version = "safevote-sig-pairs-v1";
const raw =
  load !== undefined
    ? readFileSync(load)
    : Buffer.from(JSON.stringify({ version, rows: [...generate(two), ...generate(three)] }) + "\n");
const corpus = fieldsOf(parsed(raw.toString("utf8")));
if (corpus["version"] !== version) throw Error("unknown signature corpus");
const rows = listOf(corpus["rows"], (entry): Case => {
  const v = fieldsOf(entry);
  return {
    request: textOf(v["request"]),
    expected: textOf(v["expected"]),
    note: textOf(v["note"]),
  };
});
if (rows.length !== 2 * cases || new Set(rows.map((r) => r.request)).size !== rows.length)
  throw Error("wrong case count or repeated request");

function suite(type: string, batch: Case[]) {
  const target = composite.targets.find((t) => t.claims(["verify", type]));
  if (target === undefined) throw Error(`missing oracle for ${type}`);
  const reason = target.unavailable();
  if (reason !== undefined) throw Error(reason);
  for (let i = 0; i < batch.length; i += 2) {
    const good = batch[i];
    const bad = batch[i + 1];
    if (!good || !bad) throw Error(`missing acceptance/refusal pair for ${type}`);
    const words = good.request.split(" ");
    const signed = signedOf(words);
    if (
      signed.type !== type ||
      good.note !== "valid" ||
      good.expected !== "1" ||
      request(signed) !== good.request ||
      target.node(words) !== "1"
    )
      throw Error(`invalid accepted case: ${type} ${i}`);
    const expectedBad = refusal(signed, i / 2);
    if (
      bad.request !== expectedBad.request ||
      bad.note !== expectedBad.note ||
      bad.expected !== "0" ||
      target.node(bad.request.split(" ")) !== "0"
    )
      throw Error(`invalid refusal: ${type} ${i + 1} ${bad.note}`);
  }
  return { type, batch, input: Buffer.from(batch.map((r) => r.request).join("\n") + "\n") };
}

const suites = [suite(two, rows.slice(0, cases)), suite(three, rows.slice(cases))];
if (save !== undefined) writeFileSync(save, raw, { flag: "wx" });
console.log(
  JSON.stringify({
    event: "plan",
    pairs,
    casesPerType: cases,
    corpusSha256: sha256(raw),
    baseline: { ...baseline, path: relative(process.cwd(), baseline.path) },
    candidate: { ...candidate, path: relative(process.cwd(), candidate.path) },
    node: process.version,
    platform: process.platform,
    osRelease: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model,
    leanThreads: 1,
    timeUnit: "wall ms per verification including process I/O",
  }),
);

function measure(binary: ReturnType<typeof driver>, work: ReturnType<typeof suite>, pair: number) {
  const start = process.hrtime.bigint();
  const result = spawnSync(binary.path, [], {
    input: work.input,
    encoding: "utf8",
    env: { ...process.env, LEAN_NUM_THREADS: "1" },
    maxBuffer: Math.max(1024 * 1024, 2 * cases + 1),
  });
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  if (result.error) throw result.error;
  if (result.status !== 0 || result.signal !== null)
    throw Error(`${binary.name} status=${result.status} signal=${result.signal} ${result.stderr}`);
  const answers = result.stdout.split("\n");
  if (answers.pop() !== "" || answers.length !== cases)
    throw Error(`${binary.name} incomplete or extra answers for ${work.type}`);
  for (const [i, row] of work.batch.entries())
    if (answers[i] !== row.expected)
      throw Error(
        `${binary.name} pair ${pair}, ${work.type} case ${i} (${row.note}): expected ${row.expected}, got ${answers[i]}`,
      );
  const msPerVerification = elapsed / cases;
  console.log(
    JSON.stringify({
      event: "trial",
      pair,
      type: work.type,
      driver: binary.name,
      cases,
      wallMs: elapsed,
      msPerVerification,
    }),
  );
  return msPerVerification;
}

function median(samples: number[]): number {
  const sorted = samples.toSorted((a, b) => a - b);
  const lower = sorted[Math.floor((sorted.length - 1) / 2)];
  const upper = sorted[Math.floor(sorted.length / 2)];
  if (lower === undefined || upper === undefined) throw Error("missing timed trial");
  return (lower + upper) / 2;
}

const misses: string[] = [];
for (const work of suites) {
  const a: number[] = [];
  const b: number[] = [];
  for (let i = 0; i < pairs; i++) {
    const order = i % 2 === 0 ? [baseline, candidate] : [candidate, baseline];
    for (const binary of order) (binary === baseline ? a : b).push(measure(binary, work, i + 1));
  }
  if (median(b) >= median(a)) misses.push(work.type);
  console.log(
    JSON.stringify({
      event: "median",
      type: work.type,
      pairs,
      baselineMsPerVerification: median(a),
      candidateMsPerVerification: median(b),
    }),
  );
}
for (const binary of [baseline, candidate])
  if (sha256(readFileSync(binary.path)) !== binary.sha256)
    throw Error(`${binary.name} executable changed`);
if (misses.length) throw Error(`Median did not fall for ${misses.join(", ")}`);
