// Generate a self-contained, synthetic timing test. Only the checked-in
// public fixture is used. The page accepts no data and makes no requests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { draftFixture } from "../tests/draft-fixture.ts";
import { item } from "../tests/helpers.ts";
import type * as Client from "./draft-worker.ts";

declare global {
  var PrivateDraft: typeof Client;
}
type Sample = Record<
  Exclude<keyof ReturnType<typeof draftFixture>, "changedEvidence" | "presentation">,
  string
> & {
  wasmSha256: string;
  wasm: string;
  thread: string;
};

function install(data: Sample) {
  const run = document.querySelector<HTMLButtonElement>("#run");
  const cancel = document.querySelector<HTMLButtonElement>("#cancel");
  const status = document.querySelector("output");
  const result = document.querySelector("pre");
  const beginTime = document.querySelector("#begin-time");
  const finishTime = document.querySelector("#finish-time");
  if (!run || !cancel || !status || !result || !beginTime || !finishTime)
    throw Error("missing-controls");
  const decode = (key: keyof Sample) => Uint8Array.from(atob(data[key]), (ch) => ch.charCodeAt(0));
  const moduleBytes = decode("wasm");
  const review = decode("review");
  const expected = decode("submission");
  const matches = (actual: Uint8Array, reference: Uint8Array = expected) =>
    actual.length === reference.length && actual.every((b, i) => b === reference[i]);
  const show = (state: string, label: string) => {
    status.dataset["state"] = state;
    status.textContent = label;
  };
  let active: AbortController | undefined;
  async function trial() {
    if (active || !run || !cancel || !result || !beginTime || !finishTime) return;
    const controller = new AbortController();
    active = controller;
    run.disabled = true;
    cancel.disabled = false;
    result.textContent = "";
    beginTime.textContent = finishTime.textContent = "—";
    show("preparing", "Checking the record and preparing the ballot…");
    const input = {
      pin: decode("pin"),
      code: decode("code"),
      handle: decode("handle"),
      credential: decode("credential"),
      seed: decode("seed"),
      choices: decode("choices"),
      evidence: decode("evidence"),
    };
    const signature = decode("signature");
    try {
      const start = performance.now();
      const candidate = await PrivateDraft.beginDraft(moduleBytes, data.thread, input, {
        signal: controller.signal,
        timeoutMs: 600000,
      });
      const midpoint = performance.now();
      if (
        !candidate.ok ||
        !matches(candidate.tracker, review.subarray(4, 36)) ||
        !matches(candidate.signingInput, review.subarray(36))
      )
        throw Error("review");
      const beginMs = Math.round(midpoint - start);
      beginTime.textContent = (beginMs / 1000).toFixed(2) + " s";
      show("finishing", "Checking the test signature and the completed ballot…");
      const finish = performance.now();
      const completed = await candidate.finish({
        pin: input.pin,
        code: input.code,
        evidence: input.evidence,
        signature,
      });
      const finishMs = Math.round(performance.now() - finish);
      if (!completed.ok || !matches(completed.submission)) throw Error("completion");
      finishTime.textContent = (finishMs / 1000).toFixed(2) + " s";
      result.textContent = JSON.stringify(
        {
          fixture: "synthetic-draft",
          wasmSha256: data.wasmSha256,
          beginMs,
          finishMs,
          matched: true,
        },
        null,
        2,
      );
      show("passed", "Passed. The signing bytes, tracker and completed ballot all match.");
    } catch {
      beginTime.textContent = finishTime.textContent = "—";
      if (controller.signal.aborted) show("cancelled", "Cancelled. Run again for a fresh test.");
      else
        show(
          "failed",
          "Test incomplete. Check that this browser supports local WebAssembly workers and retry.",
        );
    } finally {
      controller.abort();
      active = undefined;
      run.disabled = false;
      cancel.disabled = true;
    }
  }
  run.addEventListener("click", () => void trial());
  cancel.addEventListener("click", () => active?.abort());
  window.addEventListener("pagehide", () => active?.abort());
  show("ready", "Ready to test this device.");
  run.disabled = false;
}
async function bundle(name: string) {
  const output = await build({
    entryPoints: ["wasm/draft-" + name + ".ts"],
    write: false,
    bundle: true,
    format: "iife",
    target: "es2022",
    globalName: "PrivateDraft",
  });
  return item(output.outputFiles, 0).text;
}
const wasm = readFileSync("build/wasm/draft.wasm");
const f = draftFixture();
const sample: Sample = {
  wasm: wasm.toString("base64"),
  wasmSha256: createHash("sha256").update(wasm).digest("hex"),
  thread: await bundle("thread"),
  pin: f.pin.toString("base64"),
  code: f.code.toString("base64"),
  handle: f.handle.toString("base64"),
  credential: f.credential.toString("base64"),
  choices: f.choices.toString("base64"),
  seed: f.seed.toString("base64"),
  evidence: f.evidence.toString("base64"),
  signature: f.signature.toString("base64"),
  review: f.review.toString("base64"),
  submission: f.submission.toString("base64"),
};
const script =
  (await bundle("worker")) +
  "\n;(" +
  install.toString() +
  ")(" +
  JSON.stringify(sample).replaceAll("<", "\\u003c") +
  ");";
assert(!/<\/script/i.test(script));
const digest = createHash("sha256").update(script).digest("base64");
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>SafeVote · Ballot device test</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#faf8f1;color:#123c36;font:1rem/1.5 system-ui}
main{max-width:37rem;margin:clamp(1.5rem,6vw,4rem) auto;padding:0 1rem}header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #bdcec6;padding-bottom:1rem}
b{font-size:1.2rem}small{color:#765119;background:#faebcc;padding:.25rem .6rem;border-radius:.3rem;font-weight:650}
h1{font:700 clamp(2rem,6vw,2.7rem)/1.1 Georgia,serif;letter-spacing:-.03em;margin:1.5rem 0 .75rem}
section{margin:1.5rem 0 1rem;display:grid;grid-template-columns:1fr 1fr;gap:.7rem}
section div{background:white;border:1px solid #cddcd3;border-radius:.8rem;padding:1rem .75rem;min-width:0;font-weight:600}
strong{display:block;font:700 1.55rem/1.5 system-ui;font-variant-numeric:tabular-nums}
button{font:inherit;font-weight:650;color:white;background:#07594e;border:1px solid #07594e;border-radius:.5rem;padding:.72rem 1rem}
#cancel{background:white;color:#07594e;margin-left:.4rem}button:disabled{opacity:.55}
output{display:block;margin:1.25rem 0;border-left:4px solid #07594e;background:#e8f3ee;padding:1rem}
output[data-state=failed]{border-color:#ae6017;background:#fff4da}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.83rem}summary{cursor:pointer}footer{margin-top:1rem;font-size:.88rem}
</style></head><body><main>
<header><b>✓ SafeVote</b><small>Offline test</small></header>
<h1>Time a test ballot</h1>
<p>See how long this device takes to prepare and check a ballot after a voter receives a replacement credential.</p>
<p>The sample election, choices and signature are built in. Nothing is sent or recorded. Keep this page open during the test.</p>
<section aria-label="Elapsed time"><div>Prepare<strong id="begin-time">—</strong></div><div>Finish<strong id="finish-time">—</strong></div></section>
<button id="run" disabled>Run test</button><button id="cancel" disabled>Cancel</button>
<output data-state="loading" aria-live="polite">Loading…</output>
<details><summary>Test details</summary><p>Each run starts a new WebAssembly worker. Preparation includes startup and replay. Finish checks a supplied signature, so the time excludes signing on a device.</p><pre></pre></details>
<footer>Format 2 · Synthetic data only</footer>
</main><script>${script}</script></body></html>\n`;
mkdirSync("build/device", { recursive: true });
writeFileSync("build/device/draft.html", html);
console.log("Generated build/device/draft.html");
