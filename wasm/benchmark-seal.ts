// Opt-in, offline sv-box-1 benchmark. Every input is public and synthetic.
// Run with "node wasm/benchmark-seal.ts --help". Never use these draws to vote.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { B, W } from "../remote/shared.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, item, parse, recordRowsOf } from "../tests/helpers.ts";

const { values } = parseArgs({
  options: {
    contests: { type: "string", default: "16" },
    choices: { type: "string", default: "2" },
    trials: { type: "string", default: "1" },
    module: { type: "string" },
    "compare-portable": { type: "boolean" },
    "fixed-device": { type: "string" },
    device: { type: "boolean" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(
    "node wasm/benchmark-seal.ts [--contests 1..16] [--choices 2..31] [--trials 1..20] [--module PATH] [--compare-portable] [--device] [--fixed-device SHA256]\n--fixed-device requires --device and the trusted experimental --module.\nOne synthetic ballot. At most 128 selections including one blank per contest.",
  );
  process.exit(0);
}
function count(name: "contests" | "choices" | "trials", min: number, max: number): number {
  const value = values[name];
  assert(
    /^[1-9][0-9]*$/.test(value) && +value >= min && +value <= max,
    `--${name} must be between ${min} and ${max}`,
  );
  return +value;
}
const contests = count("contests", 1, 16);
const choices = count("choices", 2, 31);
const trials = count("trials", 1, 20);
const columns = contests * (choices + 1);
assert(columns <= 128, "sv-box-1 supports at most 128 selections including blanks");
const ordinary = "build/wasm/safevote.wasm";
const fixed = values["fixed-device"];
if (fixed !== undefined) {
  assert(values.device && values.module, "--fixed-device requires --device and --module");
  assert(/^[a-f0-9]{64}$/.test(fixed), "expected a lowercase SHA-256 digest");
  assert(
    resolve(values.module) !== resolve(ordinary) &&
      realpathSync(values.module) !== resolve(ordinary),
    "expected a disposable fixed-base module",
  );
}
const paired = values["compare-portable"];
if (paired) assert(values.module && !values.device, "comparison requires a desktop --module");
const wasm = readFileSync(values.module ?? ordinary);
const portable = paired ? readFileSync(ordinary) : undefined;
if (portable) assert(!portable.equals(wasm), "comparison needs two different modules");
const hash = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

const wasmSha256 = hash(wasm);
if (fixed !== undefined) assert.equal(wasmSha256, fixed, "fixed-base module digest mismatch");

// Reuse the public guardian proofs and roster of the checked example. Only
// labels and contest shape change. Both native Lean and the browser validate it.
const rows = recordRowsOf(readFileSync("examples/box-1/record.ndjson", "utf8"));
const header = item(rows, 0);
const enrolled = item(rows, 1);
assert(header[0] === "sv-box-1" && enrolled[0] === "key");
const config = header[1];
const label = (text: string) => W.hex(B.utf8(text));
const labels = Array.from({ length: choices }, (_, i) => label("Option " + (i + 1)));
config[2] = Array.from({ length: contests }, (_, i) => [label("Question " + (i + 1)), labels]);
const pin = await B.pinFor(config);
const voter = enrolled[1];
const marks = config[2].map((_, i) => (i === contests - 1 && contests > 1 ? choices : i % choices));
// Reproducible, full-width synthetic randomness. Both browser paths still
// call the existing rejection sampler. No private request is accepted as input.
const draws = Array.from({ length: 4 * columns + contests }, (_, i) =>
  hash("sv-benchmark-draw-" + i),
);
const fixture = B.json([
  "safevote-1",
  "box-seal",
  [pin, config],
  [voter, "1", marks.map(String), draws],
]);
const native = fieldsOf(
  parse(
    execFileSync(
      "python3",
      [
        "-c",
        `
import pathlib, sys
sys.path.insert(0, "clients/python")
from safevote import SafeVote
library = pathlib.Path("build") / ("libsafevote.dylib" if sys.platform == "darwin" else "libsafevote.so")
sys.stdout.buffer.write(SafeVote(library.resolve()).seal_bytes(sys.stdin.buffer.read()))
`,
      ],
      { input: fixture, encoding: "utf8" },
    ),
  ),
);
assert.equal(native["ok"], true, "native Lean refused the synthetic fixture");
const result = fieldsOf(native["result"]);
assert.equal(result["check"], "box-seal");
assert.equal(result["electionPin"], pin);
const expected = JSON.stringify(result["body"]);

const bundle = async (entry: string, binary = wasm) =>
  item(
    (
      await build({
        entryPoints: [entry],
        bundle: true,
        format: "iife",
        target: "es2022",
        minify: true,
        write: false,
        define: { SAFE_VOTE_WASM: JSON.stringify(binary.toString("base64")) },
      })
    ).outputFiles,
    0,
  ).text;
const scripts = await Promise.all(
  ["ui/web/example.ts", "ui/web/verifier.ts", "remote/protocol.ts"].map((entry) => bundle(entry)),
);
const voterScript = await bundle("wasm/voter.ts");
const control = portable ? await bundle("wasm/voter.ts", portable) : undefined;
// Both the portable page and the desktop comparison exercise the actual
// voter adapter. The synthetic draws exist only inside an isolated test page.
async function measure(input: {
  classic: typeof SafeVoteBox;
  pin: string;
  config: typeof config;
  voter: typeof voter;
  marks: number[];
  draws: string[];
  lean: boolean;
}) {
  const box = SafeVoteBox;
  if ((input.classic.prepare !== box.prepare) !== input.lean) throw Error("unexpected-sealer");
  const election = await box.election(input.pin, input.config);
  const random = input.draws.map((hex) => SafeVoteWeb.raw(hex, 32));
  let index = 0;
  // Confined to this empty, offline test page, discarded after each run.
  const descriptor = Object.getOwnPropertyDescriptor(crypto, "getRandomValues");
  Object.defineProperty(crypto, "getRandomValues", {
    configurable: true,
    value: (target: Uint8Array) => {
      const next = random[index++];
      if (!next || target.length !== next.length) throw Error("unexpected-randomness");
      target.set(next);
      return target;
    },
  });
  try {
    const start = performance.now();
    const draft = await box.prepare(election, input.voter, 1, input.marks);
    const sealed = performance.now();
    const ciphertexts = await box.checkBody(election, draft.body);
    const checked = performance.now();
    if (index !== input.draws.length || ciphertexts.length !== election.width)
      throw Error("incomplete-ballot");
    return {
      body: JSON.stringify(draft.body),
      selfCheck: input.classic.checkBody === box.checkBody ? "typescript" : "wasm",
      sealMs: Math.round(sealed - start),
      checkMs: Math.round(checked - sealed),
      totalMs: Math.round(checked - start),
    };
  } finally {
    if (descriptor) Object.defineProperty(crypto, "getRandomValues", descriptor);
    else Reflect.deleteProperty(crypto, "getRandomValues");
  }
}

if (values.device) {
  assert(trials === 1, "reload the device page between trials");
  const { writeDevicePage } = await import("./device-page.ts");
  const script = [...scripts, "const originalBox = globalThis.SafeVoteBox;", voterScript].join(
    "\n;\n",
  );
  const probe = `async (data) => {
    const {body, selfCheck, ...timing} = await (${measure.toString()})({...data, classic: originalBox, lean: true});
    if (selfCheck !== "wasm" || body !== data.expected) throw Error("native mismatch");
    return {...timing, nativeMatch: true};
  }`;
  const page = writeDevicePage(
    script,
    probe,
    { pin, config, voter, marks, draws, expected },
    {
      ...(fixed ? { fixture: "seal-fixed", backend: "fixed-base" } : { fixture: "seal" }),
      wasmSha256,
      contests,
      choices,
      columns,
    },
  );
  mkdirSync("build/device", { recursive: true });
  const file = fixed ? `build/device/seal-fixed-${contests}.html` : "build/device/seal.html";
  writeFileSync(file, page);
  console.log(hash(page), file);
  process.exit(0);
}

const browser = await launchBrowser(process.env["CHROMIUM"]);
const dir = mkdtempSync(join(tmpdir(), "sv-browser-bench-"));
try {
  const file = join(dir, "index.html");
  writeFileSync(file, "<!doctype html><title>Synthetic test</title>");
  const samples = [];
  for (let run = 1; run <= trials; run++) {
    // Alternate first position. No page, worker or ballot is reused across trials.
    for (const candidate of run % 2 ? [true, false] : [false, true]) {
      const page = await browser.newPage();
      await page.context().setOffline(true);
      await page.goto(pathToFileURL(file).href);
      for (const content of scripts) await page.addScriptTag({ content });
      const classic = await page.evaluateHandle(() => SafeVoteBox);
      const adapter = candidate ? voterScript : control;
      if (adapter) await page.addScriptTag({ content: adapter });
      const sample = await page.evaluate(measure, {
        classic,
        pin,
        config,
        voter,
        marks,
        draws,
        lean: adapter !== undefined,
      });
      const { body, ...timing } = sample;
      assert(body === expected, "unsigned ballot differs from native Lean");
      assert.equal(timing.selfCheck, adapter ? "wasm" : "typescript");
      samples.push({
        run,
        sealer: candidate ? "wasm" : control ? "portable" : "typescript",
        ...timing,
      });
      await page.context().close();
    }
  }
  console.log(
    JSON.stringify(
      {
        schema: portable ? "sv-box-1-paired-wasm-v1" : "sv-box-1-seal-benchmark-v1",
        ...(portable ? { portableSha256: hash(portable) } : {}),
        engine: chosenEngine(),
        browser: browser.version(),
        platform: process.platform,
        arch: process.arch,
        cpu: cpus()[0]?.model,
        wasmBytes: wasm.length,
        wasmSha256,
        contests,
        choices,
        columns,
        trials,
        nativeBodySha256: hash(expected),
        samples,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
