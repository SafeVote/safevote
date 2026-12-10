// Opt-in, offline sv-box-1 benchmark. Every input is public and synthetic.
// Run with "node wasm/benchmark-seal.ts --help". Never use these draws to vote.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { runBox } from "../remote/native-box.ts";
import { B, W } from "../remote/shared.ts";
import { coreNotices, haclNotices } from "../scripts/web-notices.ts";
import type * as Client from "./client.ts";
import { observe, withSealMemory } from "./observe-memory.ts";
import { sealPairPage } from "./seal-pair-page.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, item, parse, recordRowsOf } from "../tests/helpers.ts";

declare global {
  var SafeVoteLean: typeof Client;
}

const { values } = parseArgs({
  options: {
    contests: { type: "string", default: "16" },
    choices: { type: "string", default: "2" },
    trials: { type: "string", default: "1" },
    module: { type: "string" },
    "compare-portable": { type: "boolean" },
    "fixed-device": { type: "string" },
    "hacl-device": { type: "boolean" },
    device: { type: "boolean" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(
    "node wasm/benchmark-seal.ts [--contests 1..16] [--choices 2..31] [--trials 1..20] [--module PATH] [--compare-portable] [--device] [--fixed-device SHA256]\n--hacl-device compares both built modules offline for 2 or 16 contests of 2 choices. Use it alone with --contests.\n--fixed-device requires --device and the trusted experimental --module.\nOne synthetic ballot. At most 128 selections including one blank per contest.",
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
const hacl = values["hacl-device"];
const candidatePath = "build/wasm-hacl/safevote.wasm";
if (hacl)
  assert(
    (contests === 2 || contests === 16) &&
      choices === 2 &&
      trials === 1 &&
      !values.device &&
      !values["compare-portable"] &&
      values.module === undefined &&
      fixed === undefined,
    "--hacl-device needs 2 or 16 contests with 2 choices, 1 trial and no other mode or module",
  );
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
const wasm = readFileSync(hacl ? candidatePath : (values.module ?? ordinary));
const portable = paired || hacl ? readFileSync(ordinary) : undefined;
if (portable) assert(!portable.equals(wasm), "comparison needs two different modules");
const hash = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

const wasmSha256 = hash(wasm);
if (hacl)
  assert.equal(
    readFileSync(candidatePath + ".sha256", "utf8").trim(),
    wasmSha256,
    "HACL* module digest mismatch",
  );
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
// Both backends receive the same fixed public draws directly in the request.
const draws = Array.from({ length: 4 * columns + contests }, (_, i) =>
  hash("sv-benchmark-draw-" + i),
);
const fixture = B.json([
  "safevote-1",
  "box-seal",
  [pin, config],
  [voter, "1", marks.map(String), draws],
]);
const sealed = (await runBox("private-box", fixture)).trimEnd();
const native = fieldsOf(parse(sealed));
assert.equal(native["ok"], true, "native Lean refused the synthetic fixture");
const result = fieldsOf(native["result"]);
assert.equal(result["check"], "box-seal");
assert.equal(result["electionPin"], pin);
const expected = JSON.stringify(result["body"]);

// Check the exact same body in a second worker. Compare both complete replies
// with native Lean, including every ciphertext, before publishing any timing.
const proof = B.json(["safevote-1", "box-check-body", [pin, config], result["body"]]);
const checked = (await runBox("private-box", proof)).trimEnd();
const verification = fieldsOf(parse(checked));
assert.equal(verification["ok"], true);
const report = fieldsOf(verification["result"]);
assert.equal(report["check"], "box-check-body");
assert.equal(report["electionPin"], pin);
const ciphertexts = report["ciphertexts"];
assert(Array.isArray(ciphertexts) && ciphertexts.length === columns);

const bundle = await build({
  entryPoints: [join(import.meta.dirname, "client.ts")],
  bundle: true,
  format: "iife",
  globalName: "SafeVoteLean",
  target: "es2022",
  minify: true,
  write: false,
});
const script = item(bundle.outputFiles, 0).text;
const data = {
  sealRequest: new TextDecoder().decode(fixture),
  checkRequest: new TextDecoder().decode(proof),
  sealed,
  checked,
};
// Serialized into both offline device pages and the desktop test.
async function measure(input: typeof data & { source: string }) {
  const api = globalThis.SafeVoteLean;
  const bytes = Uint8Array.from(atob(input.source), (c) => c.charCodeAt(0));
  const encoder = new TextEncoder();
  const sealRequest = encoder.encode(input.sealRequest);
  const checkRequest = encoder.encode(input.checkRequest);
  const start = performance.now();
  const draft = await api.seal(bytes, sealRequest);
  const prepared = performance.now();
  if (draft !== input.sealed) throw Error("native seal mismatch");
  const verified = await api.checkBody(bytes, checkRequest);
  const end = performance.now();
  if (verified !== input.checked) throw Error("native proof mismatch");
  return {
    sealMs: Math.round(prepared - start),
    checkMs: Math.round(end - prepared),
    totalMs: Math.round(end - start),
  };
}

if (hacl) {
  assert(portable);
  const runner = `(backend) => (${withSealMemory.toString()})(async () => {
    const data = ${JSON.stringify(data).replaceAll("<", "\\u003c")};
    const source = backend === "portable" ? "${portable.toString("base64")}" : "${wasm.toString("base64")}";
    return (${measure.toString()})({...data, source});
  }, ${JSON.stringify(observe.toString())})`;
  const notices = [...coreNotices, ...haclNotices]
    .map((name) => name + "\n" + readFileSync(join("build/wasm-hacl", name), "utf8"))
    .join("\n\n");
  const page = sealPairPage(
    script,
    runner,
    {
      contests,
      choices,
      columns,
      portableSha256: hash(portable),
      haclSha256: wasmSha256,
      nativeBodySha256: hash(expected),
    },
    notices,
  );
  mkdirSync("build/device", { recursive: true });
  const file = `build/device/seal-hacl-${contests}.html`;
  writeFileSync(file, page);
  console.log(hash(page), file);
  process.exit(0);
}

if (values.device) {
  assert(trials === 1, "reload the device page between trials");
  const { writeDevicePage } = await import("./device-page.ts");
  const probe = `async (data) => ({...await (${measure.toString()})(data), nativeMatch: true})`;
  const page = writeDevicePage(
    script,
    probe,
    { ...data, source: wasm.toString("base64") },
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
    const order = portable ? (run % 2 ? [true, false] : [false, true]) : [true];
    for (const candidate of order) {
      const page = await browser.newPage();
      await page.context().setOffline(true);
      await page.goto(pathToFileURL(file).href);
      await page.addScriptTag({ content: script });
      let workers = 0;
      page.on("worker", () => workers++);
      const module = candidate ? wasm : portable;
      assert(module);
      const timing = await page.evaluate(measure, { ...data, source: module.toString("base64") });
      assert.equal(workers, 2, "expected independent seal and check workers");
      samples.push({
        run,
        sealer: candidate ? "wasm" : "portable",
        selfCheck: "wasm",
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
