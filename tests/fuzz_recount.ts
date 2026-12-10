// A deterministic differential fuzzer for the two recounts of a public record:
// the native Lean CLI and its Wasm browser worker. One integer
// seed fixes every key, every base record and every case. Both verifiers read the
// same bytes under the same pin, and any difference in what they accept, or in
// what they report once they accept, is a failure.
//
//   make reference-cli wasm
//   node tests/fuzz_recount.ts                        seed 1
//   node tests/fuzz_recount.ts --seeds 1,2,3 --cases 5000 --out DIR
//   node tests/fuzz_recount.ts --seed 3 --case 1741   one case again, record saved
//   node tests/fuzz_recount.ts --plan DIR/plan.json   a minimised case again
import { fork, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  baseOf,
  buildBase,
  catalogue,
  keyOf,
  poolKey,
  poolOf,
  poolSize,
  sampleDirectory,
  type Base,
  type BaseInfo,
} from "./fuzz/corpus.ts";
import {
  believe,
  expectedReceipt,
  expectedSummary,
  open,
  settleRows,
  toBytes,
  toLines,
  type Doc,
  type Level,
  type Mutation,
} from "./fuzz/doc.ts";
import { insideMutations } from "./fuzz/mutate_inside.ts";
import { byteMutations, tinyFiles } from "./fuzz/mutate_bytes.ts";
import { rowMutations } from "./fuzz/mutate_rows.ts";
import { textMutations } from "./fuzz/mutate_text.ts";
import {
  judge,
  leanExecutable,
  wasmPath,
  outcomeText,
  runLean,
  runWasm,
  type Input,
} from "./fuzz/oracle.ts";
import { rngFor } from "./fuzz/prng.ts";
import { fieldsOf, flagOf, integerOf, listOf, parsed, textOf } from "./fuzz/read.ts";
import { serialize } from "./fuzz/wire.ts";

/** One edit of a case: a mutation and the number its random choices come from. */
interface Step {
  name: string;
  salt: number;
}
/** Everything that decides a case. A seed and a case number give one of these. */
interface Plan {
  seed: number;
  index: number;
  /** Positions in the catalogue of the record to edit and of a record to borrow from. */
  base: number;
  donor: number;
  /** Which of the base's receipts to present, or -1 for none. */
  receipt: number;
  /** How the bytes are cut into chunks for the browser decoder. */
  chunk: number;
  steps: Step[];
}
type Kind = "accept" | "reject" | "codes" | "failure";
/** What one case did and what both verifiers said about it. */
interface Report {
  plan: Plan;
  base: string;
  /** SHA-256 over the pin, the receipt and the record bytes both verifiers read. */
  hash: string;
  size: number;
  notes: string[];
  /** Names of the mutations that changed something. */
  applied: string[];
  belief: string;
  insider: boolean;
  lean: string;
  wasm: string;
  kind: Kind;
  /** The failure class, the shared code, or `lean code / wasm code`. */
  signature: string;
  detail: string;
  /** Ways the agreed result contradicts the fuzzer's own reading of the format. */
  suspects: string[];
  /** Fields of an accepted result that differ from the base record's. */
  changed: string;
  /** Faults of Lean runs that were tried again, as when a build replaces the executable. */
  repeats: string[];
}
type Fetch = (index: number) => Promise<Base> | Base;

const root = fileURLToPath(new URL("..", import.meta.url));
const mutations: readonly Mutation[] = [
  ...rowMutations,
  ...insideMutations,
  ...textMutations,
  ...byteMutations,
];
const byName = new Map(mutations.map((mutation) => [mutation.name, mutation]));
const levels: readonly Level[] = ["rows", "text", "bytes"];
const kinds: readonly Kind[] = ["accept", "reject", "codes", "failure"];

const allowed = (mutation: Mutation, info: BaseInfo): boolean =>
  (!mutation.keys || info.generated) &&
  (mutation.casts ?? 0) <= info.casts &&
  (!mutation.empty || info.casts === 0) &&
  (!mutation.spares || info.spares);

/** The plan of case `index` under `seed`: a base, a receipt and zero to three edits. */
function planFor(seed: number, index: number, bases: readonly BaseInfo[]): Plan {
  const rng = rngFor(seed, "case", index);
  const base = rng.weighted([...bases.keys()], (i) => bases[i]?.weight ?? 0),
    info = bases[base];
  if (!info || bases.length < 2) throw Error("empty-catalogue");
  const donor = (base + 1 + rng.below(bases.length - 1)) % bases.length,
    receipt = info.receipts > 0 && rng.chance(1, 3) ? rng.below(info.receipts) : -1,
    count = rng.weighted([0, 1, 2, 3], (n) => [1, 12, 5, 2][n] ?? 0),
    pool = mutations.filter((mutation) => allowed(mutation, info));
  const steps = Array.from({ length: count }, (): Step => ({
    name: rng.weighted(pool, (mutation) => mutation.weight).name,
    salt: rng.u32(),
  }));
  return { seed, index, base, donor, receipt, chunk: rng.below(8), steps };
}

function planOf(value: unknown): Plan {
  const plan = fieldsOf(value);
  return {
    seed: integerOf(plan["seed"]),
    index: integerOf(plan["index"]),
    base: integerOf(plan["base"]),
    donor: integerOf(plan["donor"]),
    receipt: integerOf(plan["receipt"]),
    chunk: integerOf(plan["chunk"]),
    steps: listOf(plan["steps"], (entry): Step => {
      const step = fieldsOf(entry);
      return { name: textOf(step["name"]), salt: integerOf(step["salt"]) };
    }),
  };
}
function reportOf(value: unknown): Report {
  const report = fieldsOf(value),
    kind = kinds.find((candidate) => candidate === report["kind"]);
  if (!kind) throw Error("unreadable-kind");
  return {
    plan: planOf(report["plan"]),
    base: textOf(report["base"]),
    hash: textOf(report["hash"]),
    size: integerOf(report["size"]),
    notes: listOf(report["notes"], textOf),
    applied: listOf(report["applied"], textOf),
    belief: textOf(report["belief"]),
    insider: flagOf(report["insider"]),
    lean: textOf(report["lean"]),
    wasm: textOf(report["wasm"]),
    kind,
    signature: textOf(report["signature"]),
    detail: textOf(report["detail"]),
    suspects: listOf(report["suspects"], textOf),
    changed: textOf(report["changed"]),
    repeats: listOf(report["repeats"], textOf),
  };
}

// Most cases hand the decoder the 64 KiB chunks a file stream gives. Some cut
// finer, down to single bytes for small records, so that lines and multi-byte
// characters straddle chunk edges.
const chunkSize = (choice: number, length: number): number =>
  choice < 4
    ? 65536
    : choice === 4
      ? 4093
      : choice === 5
        ? 509
        : length > 16384
          ? 1021
          : choice === 6
            ? 7
            : 1;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const errorText = (cause: unknown): string =>
  cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
const caseName = (plan: Plan): string => `seed ${plan.seed} case ${plan.index}`;

// Rejections nobody awaited, collected while a case runs.
const stray: string[] = [];

/** A plan carried out: the edited record and what was done to it. */
interface Built {
  doc: Doc;
  notes: string[];
  applied: string[];
  /** What a mutation threw, if one did. */
  broken: string;
  ticket: string | null;
  hash: string;
}

/** Apply a plan's edits to its base record, level by level. */
async function build(plan: Plan, base: Base, donor: Base): Promise<Built> {
  const doc = open(base, donor, plan.receipt);
  const notes: string[] = [],
    applied: string[] = [];
  let broken = "";
  for (const step of plan.steps)
    if (!byName.has(step.name)) notes.push(`${step.name}: no such mutation`);
  for (const level of levels) {
    if (level === "text") {
      settleRows(doc);
      toLines(doc);
    }
    if (level === "bytes") toBytes(doc);
    for (const step of plan.steps) {
      const mutation = byName.get(step.name);
      if (mutation?.level !== level) continue;
      try {
        const rng = rngFor(plan.seed, "mutation", step.name, step.salt),
          change = await mutation.apply(doc, rng, step.salt);
        if (!change) {
          notes.push(`${step.name}: nothing here to edit`);
          continue;
        }
        doc.belief = believe(doc.belief, change.effect);
        doc.insider ||= mutation.keys === true;
        applied.push(step.name);
        notes.push(`${step.name}: ${change.note}`);
      } catch (cause) {
        broken ||= `${step.name}: ${errorText(cause)}`;
      }
    }
  }
  const ticket = doc.ticket === null ? null : serialize(doc.ticket),
    pristine = Buffer.from(base.rows.map((row) => row + "\n").join(""), "utf8");
  // A case that ended where it began is the base record itself.
  if (
    doc.pin === base.pin &&
    pristine.equals(doc.bytes) &&
    (ticket === null || base.receipts.includes(ticket))
  )
    doc.belief = "valid";
  const hash = createHash("sha256")
    .update(doc.pin + "\n" + (ticket ?? "-") + "\n")
    .update(doc.bytes)
    .digest("hex");
  return { doc, notes, applied, broken, ticket, hash };
}

// One edit can undo another, as when a row is appended and then cut off again,
// while the fuzzer's belief only ever moves away from valid. So before a record
// it holds invalid counts against the verifiers that accept it, look for some of
// the same edits that the fuzzer holds valid and that end in the very same input.
async function validTwin(
  plan: Plan,
  base: Base,
  donor: Base,
  hash: string,
): Promise<Built | undefined> {
  const subsets = 2 ** plan.steps.length - 1;
  for (let chosen = 0; chosen < subsets; chosen++) {
    const steps = plan.steps.filter((_, index) => Math.floor(chosen / 2 ** index) % 2 === 1),
      twin = await build({ ...plan, steps }, base, donor);
    if (!twin.broken && twin.hash === hash && twin.doc.belief === "valid") return twin;
  }
  return undefined;
}

/** Build the case, run both verifiers on it and compare. */
async function execute(plan: Plan, fetch: Fetch, timeout: number, save: string): Promise<Report> {
  const base = await fetch(plan.base),
    donor = await fetch(plan.donor),
    built = await build(plan, base, donor),
    { notes, applied, broken, ticket, hash } = built;
  let doc = built.doc;
  const input: Input = {
    pin: doc.pin,
    ticket,
    record: doc.bytes,
    chunk: chunkSize(plan.chunk, doc.bytes.length),
  };
  const report: Report = {
    plan,
    base: base.name,
    hash,
    size: doc.bytes.length,
    notes,
    applied,
    belief: doc.belief,
    insider: doc.insider,
    lean: "not run",
    wasm: "not run",
    kind: "failure",
    signature: "fuzzer error",
    detail: broken,
    suspects: [],
    changed: "",
    repeats: [],
  };
  if (!broken) {
    stray.length = 0;
    const [lean, wasm] = await Promise.all([
      runLean(input, timeout, (fault) => report.repeats.push(fault)),
      runWasm(input, timeout),
    ]);
    // Give a rejection that nobody awaited one turn to surface.
    await new Promise<void>((done) => {
      setImmediate(done);
    });
    const judgement = judge(lean, wasm);
    report.lean = outcomeText(lean);
    report.wasm = outcomeText(wasm);
    report.kind = judgement.kind;
    if (stray.length) {
      report.kind = "failure";
      report.signature = "wasm unhandled rejection";
      report.detail = stray.join("; ");
    } else if (judgement.kind === "failure") {
      report.signature = judgement.signature;
      report.detail = judgement.detail;
    } else if (judgement.kind === "codes") {
      report.signature = `${judgement.lean} / ${judgement.wasm}`;
      report.detail = "";
    } else if (judgement.kind === "reject") {
      report.signature = judgement.code;
      report.detail = "";
    } else {
      const got = judgement.summary,
        outcome = base.outcomes[plan.receipt % Math.max(1, base.outcomes.length)],
        before = { ...base.summary, receipt: plan.receipt < 0 ? "not-requested" : outcome };
      report.signature = "accept";
      report.detail = JSON.stringify(got);
      const twin = doc.belief === "invalid" ? await validTwin(plan, base, donor, hash) : undefined;
      if (twin) {
        doc = twin.doc;
        report.belief = doc.belief;
        notes.push(
          `the same input follows from ${twin.applied.join(" + ") || "no edit"} alone, which the fuzzer holds valid`,
        );
      }
      report.changed = (
        ["electionPin", "close", "admissions", "turnout", "totals", "receipt"] as const
      )
        .filter((field) => !same(got[field], before[field]))
        .join("+");
      if (doc.belief === "invalid")
        report.suspects.push("both accept a record the fuzzer holds invalid");
      if (report.changed && !doc.insider)
        report.suspects.push(`edits made without any key changed the accepted ${report.changed}`);
      if (doc.belief === "valid") {
        const want = await expectedSummary(doc),
          receipt = expectedReceipt(doc);
        for (const field of ["electionPin", "close", "admissions", "turnout", "totals"] as const)
          if (want && !same(got[field], want[field]))
            report.suspects.push(
              `both report ${field} ${JSON.stringify(got[field])} where the fuzzer counts ${JSON.stringify(want[field])}`,
            );
        if (receipt !== undefined && receipt !== got.receipt)
          report.suspects.push(
            `both call the receipt ${got.receipt} where the fuzzer expects ${receipt}`,
          );
      }
    }
    if (doc.belief === "valid" && (judgement.kind === "reject" || judgement.kind === "codes"))
      report.suspects.push("both reject a record the fuzzer holds valid");
  }
  if (save) {
    mkdirSync(save, { recursive: true });
    writeFileSync(join(save, "record.ndjson"), doc.bytes);
    writeFileSync(join(save, "pin.txt"), doc.pin + "\n");
    if (ticket !== null) writeFileSync(join(save, "receipt.json"), ticket + "\n");
    writeFileSync(join(save, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
    writeFileSync(join(save, "case.txt"), describe(report).join("\n") + "\n");
  }
  return report;
}

/** A case in words: what was edited, what each verifier said, how to run it again. */
function describe(report: Report): string[] {
  const { plan } = report;
  return [
    `${caseName(plan)}: base ${report.base}, ${report.size} bytes, input sha256 ${report.hash}`,
    `  receipt: ${plan.receipt < 0 ? "none of the base's" : "number " + plan.receipt + " of the base"}, decoder chunk choice ${plan.chunk}`,
    ...(report.notes.length ? report.notes : ["no edit"]).map((note) => "  edit: " + note),
    `  lean: ${report.lean}`,
    `  wasm: ${report.wasm}`,
    `  verdict: ${report.kind === "failure" ? "FAILURE, " : ""}${report.signature}${report.kind === "failure" && report.detail ? " (" + report.detail + ")" : ""}`,
    `  the fuzzer held the record ${report.belief}${report.insider ? ", edited with keys" : ""}${report.changed ? "; accepted result differs from the base in " + report.changed : ""}`,
    ...report.suspects.map((suspect) => "  SUSPECT: " + suspect),
    ...(report.repeats.length ? [`  lean was run again after: ${report.repeats.join(", ")}`] : []),
    `  again: node tests/fuzz_recount.ts --seed ${plan.seed} --case ${plan.index}`,
  ];
}

// ---------------------------------------------------------------------------
// Worker: builds bases and runs cases for the parent, one request at a time.

const loaded = { directory: "", bases: new Map<number, Base>() };
function fromDisk(directory: string): Fetch {
  return (index) => {
    if (loaded.directory !== directory) {
      loaded.directory = directory;
      loaded.bases.clear();
    }
    let base = loaded.bases.get(index);
    if (!base) {
      base = baseOf(parsed(readFileSync(join(directory, `base-${index}.json`), "utf8")));
      loaded.bases.set(index, base);
    }
    return base;
  };
}

async function answer(message: unknown): Promise<unknown> {
  const request = fieldsOf(parsed(textOf(message))),
    op = textOf(request["op"]);
  if (op === "key")
    return { op, key: poolKey(integerOf(request["seed"]), integerOf(request["index"])) };
  const directory = textOf(request["directory"]),
    examples = listOf(request["examples"], textOf);
  if (op === "base") {
    const index = integerOf(request["index"]),
      keys = listOf(parsed(readFileSync(join(directory, "keys.json"), "utf8")), keyOf),
      base = await buildBase(integerOf(request["seed"]), index, examples, poolOf(keys));
    writeFileSync(join(directory, `base-${index}.json`), JSON.stringify(base));
    return { op, index, size: base.rows.reduce((sum, row) => sum + row.length + 1, 0) };
  }
  if (op === "case")
    return {
      op,
      report: await execute(
        planOf(request["plan"]),
        fromDisk(directory),
        integerOf(request["timeout"]),
        textOf(request["save"]),
      ),
    };
  throw Error("unknown-request");
}

function serve(): void {
  process.on("unhandledRejection", (reason) => {
    stray.push(reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason));
  });
  // A parent that is gone has no use for the answer.
  process.on("disconnect", () => process.exit(0));
  process.on("message", (message: unknown) => {
    void answer(message).then(
      (reply) => process.send?.(JSON.stringify(reply)),
      (cause: unknown) =>
        process.send?.(JSON.stringify({ op: "error", message: errorText(cause) })),
    );
  });
}

// ---------------------------------------------------------------------------
// Parent: a bounded pool of workers, the bookkeeping and the report.

const lost = (reason: string): string => JSON.stringify({ op: "lost", reason });
interface Lane {
  /** Send one request. A worker that dies or stays silent answers `{op:"lost"}`. */
  ask: (request: unknown, deadline: number) => Promise<Record<string, unknown>>;
  stop: () => void;
}
function lane(): Lane {
  let waiting: ((reply: string) => void) | undefined,
    stopped = false,
    child = start();
  function settle(from: ChildProcess, reply: string): void {
    if (from !== child || !waiting) return;
    const resolveReply = waiting;
    waiting = undefined;
    resolveReply(reply);
  }
  function start(): ChildProcess {
    const fresh = fork(fileURLToPath(import.meta.url), ["--worker"], {
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    fresh.on("message", (message: unknown) => settle(fresh, textOf(message)));
    fresh.on("exit", (code, signal) => {
      if (fresh !== child || stopped) return;
      const reply = lost(`the worker exited with ${String(code ?? signal)}`);
      settle(fresh, reply);
      child = start();
    });
    return fresh;
  }
  return {
    async ask(request, deadline) {
      let timer: NodeJS.Timeout | undefined;
      const reply = await new Promise<string>((resolveReply) => {
        waiting = resolveReply;
        timer = setTimeout(() => {
          // Replace the worker first, so that the old one's exit is ignored.
          const silent = child;
          child = start();
          silent.kill("SIGKILL");
          const give = waiting;
          waiting = undefined;
          give?.(lost(`the worker gave no answer within ${Math.round(deadline / 1000)} s`));
        }, deadline);
        child.send(JSON.stringify(request));
      });
      clearTimeout(timer);
      return fieldsOf(parsed(reply));
    },
    stop() {
      stopped = true;
      child.kill();
    },
  };
}

/** Cases that share a failure class, a code pair or a mutation set. */
interface Group {
  count: number;
  /** The case with the fewest edits and then the smallest record. */
  best: Report;
  cases: string[];
}
type Groups = Map<string, Group>;
const smaller = (a: Report, b: Report): boolean =>
  a.applied.length !== b.applied.length ? a.applied.length < b.applied.length : a.size < b.size;
function gather(groups: Groups, key: string, report: Report): void {
  const group = groups.get(key);
  if (!group) {
    groups.set(key, { count: 1, best: report, cases: [caseName(report.plan)] });
    return;
  }
  group.count++;
  if (group.cases.length < 6) group.cases.push(caseName(report.plan));
  if (smaller(report, group.best)) group.best = report;
}
const ordered = (groups: Groups): [string, Group][] =>
  [...groups].toSorted(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1));
const clip = (text: string, limit: number): string =>
  text.length > limit ? text.slice(0, limit - 1) + "…" : text;
const slug = (text: string): string =>
  clip(
    text
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-|-$/g, ""),
    60,
  ) +
  "-" +
  createHash("sha256").update(text).digest("hex").slice(0, 8);

interface Options {
  seeds: number[];
  cases: number;
  jobs: number;
  timeout: number;
  out: string;
  examples: string[];
  allow: string[];
}

async function campaign(options: Options): Promise<number> {
  const { seeds, cases, timeout, out, examples } = options,
    bases = catalogue(examples),
    lanes = Array.from({ length: options.jobs }, lane),
    deadline = 2 * timeout + 120000;
  // Hand every job to the next free worker and keep the answers in job order.
  const spread = async <Job, Result>(
    jobs: readonly Job[],
    run: (worker: Lane, job: Job) => Promise<Result>,
    tick?: (done: number) => void,
  ): Promise<Result[]> => {
    const results: Result[] = [];
    let next = 0,
      done = 0;
    await Promise.all(
      lanes.map(async (worker) => {
        for (;;) {
          const index = next++,
            job = jobs[index];
          if (job === undefined) return;
          results[index] = await run(worker, job);
          tick?.(++done);
        }
      }),
    );
    return results;
  };
  const runCase = async (
    worker: Lane,
    directory: string,
    plan: Plan,
    save = "",
  ): Promise<Report> => {
    const reply = await worker.ask(
      { op: "case", directory, examples, plan, timeout, save },
      deadline,
    );
    if (reply["op"] === "case") return reportOf(reply["report"]);
    // A lost worker cannot report either verdict. Keep the failing case identifiable.
    return {
      plan,
      base: bases[plan.base]?.name ?? "?",
      hash: "",
      size: 0,
      notes: plan.steps.map((step) => step.name),
      applied: plan.steps.map((step) => step.name),
      belief: "unknown",
      insider: false,
      lean: "unknown",
      wasm: "no answer",
      kind: "failure",
      signature: reply["op"] === "lost" ? "wasm worker lost" : "fuzzer error in the worker",
      detail: JSON.stringify(reply["reason"] ?? reply["message"] ?? ""),
      suspects: [],
      changed: "",
      repeats: [],
    };
  };

  const failures: Groups = new Map(),
    codes: Groups = new Map(),
    suspects: Groups = new Map(),
    changes: Groups = new Map(),
    kept: Groups = new Map(),
    uses = new Map(
      mutations.filter((mutation) => mutation.weight > 0).map((mutation) => [mutation.name, 0]),
    ),
    perSeed: Record<string, unknown>[] = [],
    sizes = new Map<number, number[]>(),
    repeated: string[] = [];
  let total = 0,
    seconds = 0;
  mkdirSync(out, { recursive: true });
  for (const seed of seeds) {
    const directory = join(out, `corpus-${seed}`);
    mkdirSync(directory, { recursive: true });
    const built = performance.now();
    const keys = await spread(
      Array.from({ length: poolSize }, (_, index) => index),
      async (worker, index) =>
        keyOf((await worker.ask({ op: "key", seed, index }, deadline))["key"]),
    );
    writeFileSync(join(directory, "keys.json"), JSON.stringify(keys));
    sizes.set(
      seed,
      await spread([...bases.keys()], async (worker, index) =>
        integerOf(
          (await worker.ask({ op: "base", directory, examples, seed, index }, deadline))["size"],
        ),
      ),
    );
    const began = performance.now();
    let shown = began;
    const reports = await spread(
      Array.from({ length: cases }, (_, index) => planFor(seed, index, bases)),
      (worker, plan) => runCase(worker, directory, plan),
      (done) => {
        if (performance.now() - shown < 15000) return;
        shown = performance.now();
        const rate = (done / (shown - began)) * 1000;
        console.error(`  seed ${seed}: ${done} of ${cases} cases, ${rate.toFixed(1)} per second`);
      },
    );
    const elapsed = (performance.now() - began) / 1000,
      counts = { accept: 0, reject: 0, codes: 0, failure: 0 },
      digest = createHash("sha256"),
      lines: string[] = [];
    for (const report of reports) {
      counts[report.kind]++;
      lines.push(
        `${report.plan.index} ${report.hash} ${report.lean} | ${report.wasm} | ${report.signature}`,
      );
      for (const name of report.applied) uses.set(name, (uses.get(name) ?? 0) + 1);
      if (report.repeats.length)
        repeated.push(`${caseName(report.plan)} after ${report.repeats.join(", ")}`);
      if (report.kind === "failure") gather(failures, report.signature, report);
      if (report.kind === "codes") gather(codes, report.signature, report);
      const edits = [...new Set(report.applied)].toSorted().join(" + ") || "no edit";
      for (const suspect of report.suspects)
        gather(
          suspects,
          `${suspect.replace(/ \[.*| "[0-9a-f]{64}".*/, "")} after ${edits}`,
          report,
        );
      if (report.changed)
        gather(changes, `${report.insider ? "with keys" : "WITHOUT KEYS"}: ${edits}`, report);
      else if (report.kind === "accept" && report.applied.length)
        gather(kept, `${report.insider ? "with keys" : "without keys"}: ${edits}`, report);
    }
    digest.update(lines.join("\n"));
    writeFileSync(join(out, `cases-${seed}.txt`), lines.join("\n") + "\n");
    const summary = {
      seed,
      cases,
      seconds: Math.round(elapsed * 10) / 10,
      casesPerSecond: Math.round((cases / elapsed) * 10) / 10,
      buildSeconds: Math.round((began - built) / 100) / 10,
      ...counts,
      digest: digest.digest("hex"),
    };
    perSeed.push(summary);
    total += cases;
    seconds += elapsed;
    console.log(
      `seed ${seed}: ${cases} cases in ${summary.seconds} s (${summary.casesPerSecond} per second, ${options.jobs} workers, bases built in ${summary.buildSeconds} s)`,
    );
    console.log(
      `  both accept ${counts.accept}, both reject with one code ${counts.reject}, both reject with two codes ${counts.codes}, FAILURES ${counts.failure}`,
    );
    console.log(`  digest of every case hash and verdict: ${summary.digest}`);
  }

  // Shrink one case per failure class: fewer edits, no receipt, a smaller base.
  const worker = lanes[0];
  const saved = new Map<string, string>();
  for (const [signature, group] of failures) {
    if (!worker || signature === "wasm worker lost") continue;
    const again = (plan: Plan, save = ""): Promise<Report> =>
        runCase(worker, join(out, `corpus-${plan.seed}`), plan, save),
      holds = (report: Report): boolean =>
        report.kind === "failure" && report.signature === signature;
    let best = group.best;
    for (let i = 0; best.plan.steps.length > 1 && i < best.plan.steps.length;) {
      const trial = await again({ ...best.plan, steps: best.plan.steps.toSpliced(i, 1) });
      if (holds(trial)) best = trial;
      else i++;
    }
    if (best.plan.receipt >= 0) {
      const trial = await again({ ...best.plan, receipt: -1 });
      if (holds(trial)) best = trial;
    }
    const needs = best.plan.steps.flatMap((step) => byName.get(step.name) ?? []),
      bytes = sizes.get(best.plan.seed) ?? [],
      candidates = [...bases.keys()]
        .filter((index) => {
          const info = bases[index];
          return info !== undefined && needs.every((mutation) => allowed(mutation, info));
        })
        .toSorted((a, b) => (bytes[a] ?? 0) - (bytes[b] ?? 0));
    search: for (const base of candidates) {
      if ((bytes[base] ?? 0) >= (bytes[best.plan.base] ?? 0)) break;
      for (let bump = 0; bump < 4; bump++) {
        const trial = await again({
          ...best.plan,
          base,
          donor: best.plan.donor === base ? (base + 1) % bases.length : best.plan.donor,
          receipt: -1,
          steps: best.plan.steps.map((step) => ({ ...step, salt: (step.salt + bump) >>> 0 })),
        });
        if (holds(trial) && trial.size < best.size) {
          best = trial;
          break search;
        }
      }
    }
    // The same failure from a file of a few bytes, or else from one row alone.
    let reduced = false;
    for (let salt = 0; salt < tinyFiles && !reduced; salt++) {
      const trial = await again({
        ...best.plan,
        receipt: -1,
        steps: [{ name: "tiny-file", salt }],
      });
      if (holds(trial)) {
        best = trial;
        reduced = true;
      }
    }
    for (let row = 0; row < 40 && !reduced; row++) {
      const trial = await again({
        ...best.plan,
        steps: [...best.plan.steps, { name: "only-row", salt: row }],
      });
      if (holds(trial) && trial.size < best.size) {
        best = trial;
        reduced = true;
      }
    }
    const directory = join(out, "failures", slug(signature));
    group.best = await again(best.plan, directory);
    saved.set(signature, directory);
  }
  for (const each of lanes) each.stop();

  const known = (signature: string): boolean => options.allow.includes(signature);
  const fresh = [...failures.keys()].filter((signature) => !known(signature));
  console.log(
    `\n${total} cases over ${seeds.length} seed${seeds.length === 1 ? "" : "s"} in ${seconds.toFixed(1)} s of case time, ${(total / Math.max(seconds, 0.001)).toFixed(1)} per second`,
  );
  if (repeated.length)
    console.log(
      `\nLean was run again in ${repeated.length} cases after a fault, as when a build replaces the executable; a fault that recurred is listed as a failure. First: ${repeated.slice(0, 3).join("; ")}`,
    );
  console.log(`\nFAILURES: ${failures.size} class${failures.size === 1 ? "" : "es"}`);
  for (const [signature, group] of ordered(failures)) {
    console.log(
      `\n  ${signature}${known(signature) ? " (allowed)" : ""}: ${group.count} cases, such as ${group.cases.join(", ")}`,
    );
    console.log(
      `  smallest found, saved in ${saved.get(signature) ?? "no directory"} (replay with --plan …/plan.json):`,
    );
    for (const line of describe(group.best).slice(0, -1)) console.log("    " + line);
  }
  console.log(
    `\nSUSPECTS, where both verifiers agree against the fuzzer's reading: ${suspects.size}`,
  );
  for (const [reason, group] of ordered(suspects)) {
    console.log(`\n  ${reason}: ${group.count} cases, such as ${group.cases.join(", ")}`);
    for (const line of describe(group.best)) console.log("    " + line);
  }
  console.log(
    `\nBoth accept with a result unlike the base's, by the edits that did it: ${changes.size}`,
  );
  for (const [edits, group] of ordered(changes))
    console.log(
      `  ${String(group.count).padStart(6)}  ${edits}  (${group.best.changed}; ${caseName(group.best.plan)})`,
    );
  console.log(`\nBoth accept an edited record with the base's own result: ${kept.size}`);
  for (const [edits, group] of ordered(kept))
    console.log(`  ${String(group.count).padStart(6)}  ${edits}  (${caseName(group.best.plan)})`);
  console.log(`\nBoth reject with different codes, lean / wasm: ${codes.size} pairs`);
  for (const [pair, group] of ordered(codes))
    console.log(
      `  ${String(group.count).padStart(6)}  ${pair}  (${caseName(group.best.plan)}: ${clip(group.best.notes.join("; "), 110)})`,
    );
  const idle = [...uses].filter(([, count]) => count === 0).map(([name]) => name);
  console.log(
    `\nMutations applied: ${[...uses.values()].reduce((sum, count) => sum + count, 0)} in ${uses.size - idle.length} of ${uses.size} kinds${idle.length ? "; never applied: " + idle.join(", ") : ""}`,
  );
  const table = (groups: Groups): Record<string, unknown>[] =>
    ordered(groups).map(([key, group]) => ({
      key,
      count: group.count,
      cases: group.cases,
      smallest: group.best,
      saved: saved.get(key),
    }));
  const file = join(out, "summary.json");
  writeFileSync(
    file,
    JSON.stringify(
      {
        seeds: perSeed,
        failures: table(failures),
        suspects: table(suspects),
        changed: table(changes),
        unchanged: table(kept),
        codes: table(codes),
        repeated,
        uses: Object.fromEntries(uses),
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`\nEvery table with its smallest case: ${file}`);
  if (fresh.length || suspects.size) {
    console.log(
      `\nFAILED: ${fresh.length} failure class${fresh.length === 1 ? "" : "es"} not allowed, ${suspects.size} suspect group${suspects.size === 1 ? "" : "s"}`,
    );
    return 1;
  }
  console.log(
    failures.size
      ? "\nNothing new: every failure class listed above is allowed."
      : "\nNative and Wasm agree on acceptance and every accepted summary.",
  );
  return 0;
}

/** One case in this process, with its record written out. */
async function single(plan: Plan, options: Options): Promise<number> {
  const keys = Array.from({ length: poolSize }, (_, index) => poolKey(plan.seed, index)),
    built = new Map<number, Promise<Base>>();
  const fetch: Fetch = (index) => {
    const base = built.get(index) ?? buildBase(plan.seed, index, options.examples, poolOf(keys));
    built.set(index, base);
    return base;
  };
  const directory = join(options.out, `seed-${plan.seed}-case-${plan.index}`),
    report = await execute(plan, fetch, options.timeout, directory);
  for (const line of describe(report)) console.log(line);
  if (report.kind === "accept") console.log("  result: " + report.detail);
  console.log(`  plan: ${JSON.stringify(plan)}`);
  console.log(`  saved: ${directory}`);
  return report.kind === "failure" || report.suspects.length ? 1 : 0;
}

function wholeNumber(text: string, name: string): number {
  if (!/^[0-9]{1,15}$/.test(text)) throw Error(`--${name} takes a whole number`);
  return Number(text);
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      worker: { type: "boolean", default: false },
      seed: { type: "string", default: "1" },
      seeds: { type: "string" },
      cases: { type: "string", default: "2000" },
      case: { type: "string" },
      plan: { type: "string" },
      jobs: { type: "string" },
      timeout: { type: "string", default: "60" },
      out: { type: "string", default: join(tmpdir(), "safevote-fuzz") },
      example: { type: "string", multiple: true, default: [] },
      allow: { type: "string", multiple: true, default: [] },
    },
  });
  const out = resolve(values.out),
    extra = values.example.map((directory) => resolve(directory)),
    planFile = values.plan === undefined ? undefined : resolve(values.plan);
  // Bases name the sample by its path from the repository root.
  process.chdir(root);
  if (values.worker) {
    serve();
    return -1;
  }
  const options: Options = {
    seeds: (values.seeds ?? values.seed).split(",").map((seed) => wholeNumber(seed, "seeds")),
    cases: wholeNumber(values.cases, "cases"),
    jobs: Math.max(
      1,
      values.jobs === undefined
        ? Math.min(12, availableParallelism() - 2)
        : wholeNumber(values.jobs, "jobs"),
    ),
    timeout: wholeNumber(values.timeout, "timeout") * 1000,
    out,
    examples: [sampleDirectory, ...extra.map((directory) => relative(root, directory))],
    allow: values.allow,
  };
  if (!existsSync(wasmPath)) {
    console.error("The browser verifier is not built. Run make wasm.");
    return 2;
  }
  if (!existsSync(leanExecutable)) {
    console.error(`Missing Format 1 verifier at ${leanExecutable}. Run make reference-cli.`);
    return 2;
  }
  if (planFile !== undefined)
    return single(planOf(parsed(readFileSync(planFile, "utf8"))), options);
  if (values.case !== undefined) {
    const [seed] = options.seeds;
    if (seed === undefined) throw Error("--case needs --seed");
    return single(
      planFor(seed, wholeNumber(values.case, "case"), catalogue(options.examples)),
      options,
    );
  }
  return campaign(options);
}

const status = await main();
if (status >= 0) process.exit(status);
