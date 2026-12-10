// Disposable WASI profiling harness. No service, voter inputs, or files supplied
// by a voter. Only the fixed public example crosses a fresh worker boundary.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { W } from "../remote/shared.ts";
import { item, recordRowsOf } from "../tests/helpers.ts";

interface Job {
  module: Uint8Array<ArrayBuffer>;
  op: "seal" | "check_body" | "challenge" | "recount";
  input: string;
  pin: string;
  expected: string;
}
type Entry = (address: number, length: number) => number;
type Api = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  start(): number;
  malloc(length: number): number;
  free(address: number): void;
  seal: Entry;
  check_body: Entry;
  challenge: Entry;
  stream_start: Entry;
  stream_feed: Entry;
  stream_finish(): number;
};

function isJob(value: unknown): value is Job {
  return (
    typeof value === "object" &&
    value !== null &&
    "module" in value &&
    value.module instanceof Uint8Array &&
    "op" in value &&
    (value.op === "seal" ||
      value.op === "check_body" ||
      value.op === "challenge" ||
      value.op === "recount") &&
    "input" in value &&
    typeof value.input === "string" &&
    "expected" in value &&
    typeof value.expected === "string" &&
    "pin" in value &&
    typeof value.pin === "string"
  );
}

function isApi(api: WebAssembly.Exports): api is Api {
  return (
    api["memory"] instanceof WebAssembly.Memory &&
    [
      "start",
      "malloc",
      "free",
      "seal",
      "check_body",
      "challenge",
      "stream_start",
      "stream_feed",
      "stream_finish",
    ].every((name) => typeof api[name] === "function")
  );
}

async function profile(job: Job) {
  const begin = performance.now();
  const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
  let haclCalls = 0,
    calls = 0,
    powMs = 0,
    powStart = 0,
    jointStart = 0,
    jointMs = 0,
    jointCalls = 0,
    combCalls = 0,
    combMs = 0,
    keyTableCalls = 0,
    keyTableMs = 0,
    fixedStart = 0,
    fixedMulMs = 0,
    fixedMulCalls = 0,
    subgroupStart = 0,
    subgroupMs = 0,
    subgroupCalls = 0,
    configMs = 0,
    configStart = 0,
    configPowMs = 0;
  // A comb check covers a whole selection, including its challenge hash.
  // Charge any inner power probes to their own counters exactly once.
  const innerMs = () => powMs + jointMs + subgroupMs + fixedMulMs;
  let outer = 0,
    outerStart = 0,
    innerStart = 0;
  let inConfig = false;
  let limbStart = 0,
    active = 0,
    mulCalls = 0,
    divCalls = 0,
    mulMs = 0,
    divMs = 0;
  const event = (id: number) => {
    const t = performance.now();
    switch (id) {
      case 0:
        powStart = t;
        break;
      case 1:
        calls++;
        powMs += t - powStart;
        if (inConfig) configPowMs += t - powStart;
        break;
      case 2:
        inConfig = true;
        configStart = t;
        break;
      case 3:
        inConfig = false;
        configMs += t - configStart;
        break;
      case 4:
        jointStart = t;
        break;
      case 5:
        jointCalls++;
        jointMs += t - jointStart;
        if (inConfig) configPowMs += t - jointStart;
        break;
      case 6:
      case 8:
        if (active) throw Error("nested limb probe");
        active = id;
        limbStart = t;
        break;
      case 7:
        if (active !== 6) throw Error("unmatched multiplication probe");
        active = 0;
        mulCalls++;
        mulMs += t - limbStart;
        break;
      case 9:
        if (active !== 8) throw Error("unmatched division probe");
        active = 0;
        divCalls++;
        divMs += t - limbStart;
        break;
      case 10:
        subgroupStart = t;
        break;
      case 11:
        subgroupCalls++;
        subgroupMs += t - subgroupStart;
        if (inConfig) configPowMs += t - subgroupStart;
        break;
      case 12:
        haclCalls++;
        break;
      case 13:
        fixedStart = t;
        break;
      case 14:
        fixedMulCalls++;
        fixedMulMs += t - fixedStart;
        break;
      case 15:
      case 17:
        if (outer) throw Error("nested comb probe");
        outer = id;
        outerStart = t;
        innerStart = innerMs();
        break;
      case 16:
      case 18: {
        if (outer !== id - 1) throw Error("unmatched comb probe");
        const elapsed = t - outerStart - (innerMs() - innerStart);
        if (id === 16) {
          combCalls++;
          combMs += elapsed;
        } else {
          keyTableCalls++;
          keyTableMs += elapsed;
        }
        outer = 0;
        break;
      }
      default:
        throw Error("unknown probe");
    }
  };
  const module = await WebAssembly.compile(job.module);
  const compiled = performance.now();
  const instance = await WebAssembly.instantiate(module, {
    ...wasi.getImportObject(),
    safevote_profile: { event },
  });
  wasi.initialize(instance);
  const api = instance.exports;
  assert(isApi(api));
  assert.equal(api.start(), 1);
  const initialized = performance.now();
  const initPowCalls = calls;
  haclCalls = calls = powMs = jointCalls = jointMs = configMs = configPowMs = 0;
  subgroupCalls = subgroupMs = fixedMulCalls = fixedMulMs = 0;
  combCalls = combMs = keyTableCalls = keyTableMs = 0;
  assert.equal(outer, 0);
  assert.equal(active, 0);
  mulCalls = divCalls = mulMs = divMs = 0;
  let coreMs = 0;
  const invoke = (bytes: Uint8Array, fn: Entry, arg = bytes.length) => {
    const p = api.malloc(bytes.length);
    assert(p > 0);
    new Uint8Array(api.memory.buffer, p, bytes.length).set(bytes);
    const before = performance.now();
    const answer = fn(p, arg);
    coreMs += performance.now() - before;
    api.free(p);
    return answer;
  };
  const input = Buffer.from(job.input);
  let answer: number;
  if (job.op === "recount") {
    assert.equal(invoke(Buffer.from(job.pin + "\0"), api.stream_start, 0), 0);
    for (let i = 0; i < input.length; i += 65536)
      assert.equal(invoke(input.subarray(i, i + 65536), api.stream_feed), 0);
    const before = performance.now();
    answer = api.stream_finish();
    coreMs += performance.now() - before;
  } else answer = invoke(input, api[job.op]);
  const bytes = Buffer.from(api.memory.buffer);
  const end = bytes.indexOf(0, answer);
  assert(answer > 0 && end > answer);
  assert(bytes.toString("utf8", answer, end) === job.expected, "native output mismatch");
  assert(calls > 0 && powMs > 0 && !inConfig, "missing arithmetic probes");
  if (job.op !== "recount") assert(configMs > 0, "missing configuration probe");
  assert.equal(active, 0);
  assert.equal(outer, 0);
  assert.equal(mulCalls > 0, divCalls > 0);
  assert(mulMs + divMs <= coreMs);
  // The reciprocal path trades divisions for products. A missing compiler
  // substitution can preserve every verdict while restoring long division.
  if (job.op === "recount" && jointCalls > 0)
    assert(5 * divCalls < mulCalls, "check reciprocal reduction and bit extraction");
  const arithmeticMs = innerMs() + combMs + keyTableMs;
  assert(arithmeticMs <= coreMs, "overlapping arithmetic probes");
  return {
    limbs: mulCalls ? { mulCalls, divCalls, mulMs, divMs } : null,
    op: job.op,
    compileMs: compiled - begin,
    initMs: initialized - compiled,
    initPowCalls,
    coreMs,
    haclCalls,
    powCalls: calls,
    powMs,
    jointCalls,
    jointMs,
    subgroupCalls,
    subgroupMs,
    fixedMulCalls,
    fixedMulMs,
    combCalls,
    combMs,
    keyTableCalls,
    keyTableMs,
    arithmeticMs,
    otherCoreMs: coreMs - arithmeticMs,
    trustMs: job.op === "recount" ? null : configMs,
    trustPowMs: job.op === "recount" ? null : configPowMs,
    linearBytesAtExit: api.memory.buffer.byteLength,
  };
}

if (!isMainThread) {
  assert(parentPort && isJob(workerData));
  const report = parentPort.postMessage.bind(parentPort);
  report(await profile(workerData));
} else {
  const module = new Uint8Array(readFileSync(item(process.argv, 2)));
  const backend = item(process.argv, 3);
  assert(["portable", "fixed", "gmp", "hacl", "hacl-public"].includes(backend));
  const joint = backend === "portable" || backend === "hacl" || backend === "fixed";
  const pin = readFileSync("examples/box-1/fingerprint.txt", "utf8").trim();
  const input = readFileSync("examples/box-1/record.ndjson", "utf8");
  const rows = recordRowsOf(input);
  const header = item(rows, 0),
    voter = item(rows, 1);
  assert(header[0] === "sv-box-1" && voter[0] === "key");
  const trust = [pin, header[1]];
  const draws = Array.from({ length: 30 }, (_, i) => W.scalar(W.Q - BigInt(i + 1)));
  const fixture = execFileSync(
    "lake",
    ["env", "lean", "--run", "tests/Seal.lean", "with-profile"],
    {
      encoding: "utf8",
    },
  )
    .trimEnd()
    .split("\n");
  const body: unknown = JSON.parse(item(fixture, 0));
  const jobs: Job[] = [
    {
      module,
      pin,
      op: "seal",
      input: JSON.stringify([
        "safevote-1",
        "box-seal",
        trust,
        [voter[1], "4294967295", ["1", "2"], draws],
      ]),
      expected: JSON.stringify({
        ok: true,
        result: { body, check: "box-seal", electionPin: pin },
        version: 1,
      }),
    },
    {
      module,
      pin,
      op: "check_body",
      input: JSON.stringify(["safevote-1", "box-check-body", trust, body]),
      expected: item(fixture, 1),
    },
    {
      module,
      pin,
      op: "challenge",
      input: item(fixture, 2),
      expected: item(fixture, 3),
    },
    {
      module,
      pin,
      op: "recount",
      input,
      expected: execFileSync(".lake/build/bin/safevote-reference", ["recount", pin], {
        input,
        encoding: "utf8",
      }).trimEnd(),
    },
  ];
  for (const job of jobs) {
    const started = performance.now();
    const worker = new Worker(new URL(import.meta.url), { workerData: job });
    let launchMs = 0;
    worker.once("online", () => {
      launchMs = performance.now() - started;
    });
    const stats = await new Promise<object>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => reject(Error("worker stopped before reporting")));
    });
    assert("jointCalls" in stats && typeof stats.jointCalls === "number");
    assert("subgroupCalls" in stats && typeof stats.subgroupCalls === "number");
    // Each of three admissions contains seven selections across two contests.
    // Each comb check replaces four joint products and two subgroup checks.
    const ballots = { seal: 0, check_body: 1, challenge: 1, recount: 3 };
    assert("initPowCalls" in stats);
    assert.equal(stats.initPowCalls, 0, "selection tables must initialize lazily");
    const tables = joint ? ballots[job.op] : 0;
    const selections = 7 * tables;
    assert("keyTableCalls" in stats && "combCalls" in stats);
    assert.equal(stats.keyTableCalls, tables, "expected one public key table per ballot");
    assert.equal(stats.combCalls, selections, "unexpected comb selection count");
    // Count only standalone powers modulo the fixed group prime. RSA and
    // interpolation during recount still take the Lean runtime path.
    const groupPowers = { seal: 64, check_body: 5, challenge: 19, recount: 40 };
    // Six coefficients, two components per selection, two shares per column.
    const checks = { seal: 6, check_body: 20, challenge: 20, recount: 62 };
    assert.equal(
      stats.subgroupCalls,
      joint ? checks[job.op] - 2 * selections : 0,
      "unexpected public subgroup check count",
    );
    assert(
      "limbs" in stats && (stats.limbs !== null) === (backend !== "gmp"),
      "unexpected runtime probes",
    );
    // The seal has exactly six public coefficient products. The opening
    // recheck may use the same products as the unsigned proof check only.
    const publicProducts = { seal: 6, check_body: 38, challenge: 38, recount: 130 };
    assert.equal(
      stats.jointCalls,
      joint ? publicProducts[job.op] - 4 * selections : 0,
      "unexpected public product count",
    );
    const additional: number =
      backend === "hacl-public" ? 2 * publicProducts[job.op] + checks[job.op] : 0;
    // The inverse table initializes only on the first public selection.
    const ordinary: number =
      backend === "hacl" || backend === "hacl-public" ? groupPowers[job.op] : 0;
    // Two tables of 128 rows with three products per row. Seven powers
    // per selection and two per contest each consume exactly 128 rows.
    const fixedSeal = job.op === "seal" && backend === "fixed";
    if (fixedSeal) {
      assert("powCalls" in stats);
      assert.equal(stats.powCalls, 4, "expected three public share powers and one key check");
    }
    assert("fixedMulCalls" in stats);
    assert.equal(stats.fixedMulCalls, fixedSeal ? (2 * 3 + 7 * 7 + 2 * 2) * 128 : 0);
    assert("haclCalls" in stats);
    assert.equal(stats.haclCalls, ordinary + additional);
    console.log(
      JSON.stringify({ backend, ...stats, launchMs, wallMs: performance.now() - started }),
    );
  }
}
