// Generate a single-file, synthetic SVT1 benchmark. From the repository root:
// node wasm/tally-device.ts [ballots]  (1–64, default 4)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { verifyAgreement } from "../clients/typescript/safevote.ts";
import { item } from "../tests/helpers.ts";
import type * as TallyMeter from "./tally-device-memory.ts";
import type * as WorkerClient from "./format2-worker.ts";

declare global {
  var TallyMemory: typeof TallyMeter;
  function measuredClient(worker: typeof Worker): typeof WorkerClient;
}

interface Sample {
  ballots: number;
  wasmSha256: string;
  workloadSha256: string;
  wasm: string;
  thread: string;
  pin: string;
  code: string;
  packet: string;
  report: string;
  agreement: string;
}

// Embedded as source. All inputs are generated here, with no file chooser,
// storage, network access or browser identification in the device page.
function install(data: Sample): void {
  const run = document.querySelector<HTMLButtonElement>("#run");
  const cancel = document.querySelector<HTMLButtonElement>("#cancel");
  const compare = document.querySelector<HTMLInputElement>("#compare");
  const status = document.querySelector("output");
  const result = document.querySelector("pre");
  if (!run || !cancel || !compare || !status || !result) throw Error("missing device controls");

  const decode = (key: "wasm" | "pin" | "code" | "packet" | "report" | "agreement") => {
    const raw = atob(data[key]);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  };
  const same = (actual: Uint8Array, key: "report" | "agreement") => {
    const expected = decode(key);
    return actual.length === expected.length && actual.every((byte, i) => byte === expected[i]);
  };
  const binary = decode("wasm"),
    pin = decode("pin"),
    code = decode("code"),
    packet = decode("packet");
  const timeoutMs = 600_000;
  const defaultTimeoutMs = 30_000;
  let active: AbortController | undefined;
  cancel.addEventListener("click", () => active?.abort());
  const start = async (): Promise<void> => {
    if (active) return;
    const controller = new AbortController();
    active = controller;
    const includeAgreement = compare.checked;
    run.disabled = compare.disabled = true;
    cancel.disabled = false;
    result.textContent = "";
    status.textContent = "Starting a fresh worker…";
    let client: WorkerClient.WorkerFormat2 | undefined;
    try {
      const memory = TallyMemory.tallyMemory();
      const Format2Worker = measuredClient(memory.worker);
      const begin = performance.now();
      client = await Format2Worker.createFormat2Worker(binary, data.thread, {
        signal: controller.signal,
        timeoutMs,
      });
      const ready = performance.now();
      status.textContent = "Verifying the signed tally…";
      const startTally = performance.now();
      const reply = await client.verifyTally("test", pin, code, packet);
      const verifyMs = performance.now() - startTally;
      if (!same(reply, "report")) throw Error("native-mismatch");
      let agreementMs: number | undefined;
      if (includeAgreement) {
        status.textContent = "Checking two copies of the same record…";
        const startPair = performance.now();
        const agreed = await client.verifyAgreement("test", pin, code, packet, packet);
        agreementMs = performance.now() - startPair;
        if (!same(agreed, "agreement")) throw Error("native-mismatch");
      }
      const initMs = ready - begin;
      result.textContent = JSON.stringify(
        {
          fixture: "synthetic-svt1",
          ballots: data.ballots,
          evidenceBytes: packet.byteLength,
          wasmSha256: data.wasmSha256,
          workloadSha256: data.workloadSha256,
          nativeMatch: true,
          linearBytes: memory.report(includeAgreement),
          timeoutMs,
          defaultTimeoutMs,
          initMs: Math.round(initMs),
          initOverDefault: initMs >= defaultTimeoutMs,
          verifyMs: Math.round(verifyMs),
          verifyOverDefault: verifyMs >= defaultTimeoutMs,
          ...(agreementMs === undefined
            ? {}
            : {
                agreementMs: Math.round(agreementMs),
                agreementOverDefault: agreementMs >= defaultTimeoutMs,
              }),
        },
        null,
        2,
      );
      status.textContent =
        "Matched native Lean. Startup " +
        Math.round(initMs) +
        " ms. Tally " +
        (verifyMs / 1000).toFixed(2) +
        " s." +
        (agreementMs === undefined ? "" : " Agreement " + (agreementMs / 1000).toFixed(2) + " s.");
    } catch (error) {
      result.textContent = "";
      if (controller.signal.aborted) status.textContent = "Cancelled. No measurement saved.";
      else if (error instanceof Error && error.message === "wasm-timeout")
        status.textContent = "Timed out. No verified measurement.";
      else if (error instanceof Error && error.message === "native-mismatch")
        status.textContent = "The result differed from native Lean. No verified measurement.";
      else
        status.textContent = "Incomplete test. Check browser support for WebAssembly and workers.";
    } finally {
      client?.close();
      active = undefined;
      cancel.disabled = true;
      run.disabled = compare.disabled = false;
    }
  };
  run.addEventListener("click", () => void start());
  run.disabled = false;
  status.textContent = "Ready.";
}

async function bundle(file: string, globalName: string): Promise<string> {
  const output = await build({
    entryPoints: ["wasm/" + file + ".ts"],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(output.outputFiles, 0).text;
}

function page(worker: string, sample: Sample): string {
  const script =
    worker +
    "\n;(" +
    install.toString() +
    ")(" +
    JSON.stringify(sample).replaceAll("<", "\\u003c") +
    ");";
  assert(!/<\/script/i.test(script));
  const hash = createHash("sha256").update(script).digest("base64");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>SafeVote · Tally device test</title>
<style>
body{max-width:38rem;margin:2rem auto;padding:0 1rem;font:1.1rem/1.5 system-ui;color:#123f38;background:#f5faf8}
h1{font-size:1.9rem;line-height:1.15}strong{color:#116653}label,output,pre{display:block;margin:1rem 0}
input{width:1.1rem;height:1.1rem;accent-color:#10493e}button{font:inherit;font-weight:650;background:#10493e;color:white;padding:.75rem 1rem;border:1px solid;border-radius:.45rem}
#cancel{background:white;color:#10493e}button:disabled{opacity:.55}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.85rem}
</style></head><body><main><strong>SafeVote · Developer tools</strong>
<h1>Check a synthetic tally</h1>
<p>${sample.ballots} synthetic ${sample.ballots === 1 ? "ballot" : "ballots"} · Signed test election</p>
<p>Keep this page in the foreground. The test runs offline and compares the output with native Lean. Each step can take up to 10 minutes. Results stay on this page.</p>
<p>The report shows Wasm linear memory in bytes at startup and after each check. Its peak covers one worker and excludes the rest of the browser.</p>
<label><input id="compare" type="checkbox"> Also check agreement between two copies of this record</label>
<p>This measures the time to verify both copies. They come from the same source.</p>
<button id="run" disabled>Run test</button> <button id="cancel" disabled>Cancel</button>
<output aria-live="polite">Loading the offline test…</output><pre></pre>
</main><script>${script}</script></body></html>\n`;
}

const size = process.argv[2] ?? "4";
assert(
  process.argv.length <= 3 && /^[1-9][0-9]?$/.test(size) && Number(size) <= 64,
  "Usage: node wasm/tally-device.ts [1–64]",
);
const wasm = readFileSync("build/wasm/format2.wasm");
// Give the unmodified host a constructor scoped to this trial. The page's
// global Worker and the worker sources used by shipping clients stay intact.
const worker =
  (await bundle("tally-device-memory", "TallyMemory")) +
  "\nfunction measuredClient(Worker) {\n" +
  (await bundle("format2-worker", "Format2Worker")) +
  "\nreturn Format2Worker;\n}\n";
const thread =
  (await bundle("device-memory-thread", "DeviceMemoryThread")) +
  (await bundle("format2-thread", "Format2Thread"));
const parent = mkdtempSync(join(tmpdir(), "safevote-tally-device-"));
try {
  const directory = join(parent, "sample");
  execFileSync(process.execPath, ["tests/generate-views.ts", "--scale", size, directory], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const read = (name: string) => readFileSync(join(directory, name));
  const pin = read("definition.bin"),
    code = read("election.bin"),
    packet = read("evidence.bin");
  const agreed = verifyAgreement(".lake/build/bin/safevote", "test", pin, code, packet, packet);
  assert(Buffer.from(agreed).toString().startsWith("agreed "), "native agreement failed");
  const html = page(worker, {
    ballots: Number(size),
    wasmSha256: createHash("sha256").update(wasm).digest("hex"),
    // Every generated election differs. Identify the exact tally worker input
    // (two 32-byte pins then SVT1) without hashing during a timed trial.
    workloadSha256: createHash("sha256").update(pin).update(code).update(packet).digest("hex"),
    wasm: wasm.toString("base64"),
    thread,
    pin: pin.toString("base64"),
    code: code.toString("base64"),
    packet: packet.toString("base64"),
    report: read("report.json").toString("base64"),
    agreement: Buffer.from(agreed).toString("base64"),
  });
  mkdirSync("build/device", { recursive: true });
  const path = "build/device/tally-" + size + ".html";
  writeFileSync(path, html);
  console.log("Generated", path);
} finally {
  rmSync(parent, { recursive: true, force: true });
}
