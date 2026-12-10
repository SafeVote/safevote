// Generate a self-contained, synthetic timing test. Only the checked-in
// public fixture is used. The page accepts no data and makes no requests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { draftFixture } from "../tests/draft-fixture.ts";
import { item } from "../tests/helpers.ts";
import type { Sample } from "./draft-page.ts";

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
  presentation: f.presentation.toString("base64"),
  review: f.review.toString("base64"),
  submission: f.submission.toString("base64"),
};
const script =
  (await bundle("page")) +
  "\n;PrivateDraft.install(" +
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
section{margin:1.5rem 0 1rem;display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem}
article{background:white;border:1px solid #cddcd3;border-radius:.8rem;padding:1.2rem;overflow-wrap:anywhere}
article span{font-size:.8rem;letter-spacing:.07em;text-transform:uppercase;font-weight:650;color:#386859}
h2{margin:.25rem 0 .8rem;border-bottom:1px solid #cddcd3;padding-bottom:.65rem;font:700 1.65rem Georgia,serif}
h3{margin:0;font-size:1.1rem}article p{margin:.2rem 0 1rem}ul{margin:0;padding-left:1.4rem}li{padding:.15rem}
@media(max-width:420px){main section div{font-size:.9rem;padding:.7rem .45rem}section strong{font-size:1rem}}
section div{background:white;border:1px solid #cddcd3;border-radius:.8rem;padding:1rem .75rem;min-width:0;font-weight:600}
strong{display:block;font:700 1.55rem/1.5 system-ui;font-variant-numeric:tabular-nums}
button{font:inherit;font-weight:650;color:white;background:#07594e;border:1px solid #07594e;border-radius:.5rem;padding:.72rem 1rem}
.actions{display:flex;gap:.5rem;flex-wrap:wrap}.actions button{flex:auto}
#repeat,#cancel{background:white;color:#07594e}button:disabled{opacity:.55}
output{display:block;margin:1.25rem 0;border-left:4px solid #07594e;background:#e8f3ee;padding:1rem}
output[data-state=failed]{border-color:#ae6017;background:#fff4da}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.83rem}details{margin-top:1rem}summary{cursor:pointer}footer{margin-top:1rem;font-size:.88rem}
</style></head><body><main>
<header><b>✓ SafeVote</b><small>Offline test</small></header>
<h1>Time a test ballot</h1>
<p>See how long this device takes to find, prepare and check a ballot after a voter receives a replacement credential.</p>
<p>The sample election, choices and signature are built in. Nothing is sent or saved. Keep this page in the foreground.</p>
<section aria-label="Elapsed time"><div>Display<strong id="present-time">—</strong></div><div>Prepare<strong id="begin-time">—</strong></div><div>Finish<strong id="finish-time">—</strong></div></section>
<div class="actions"><button id="run" disabled>Run test</button><button id="repeat" disabled>Run 3 tests</button><button id="cancel" disabled>Cancel</button></div>
<output data-state="loading" aria-live="polite">Loading…</output>
<article id="ballot" aria-label="Sample ballot" hidden></article>
<details><summary>Test details</summary>
<p>Each test starts two new workers on this page. Display checks the election and updates the ballot before the screen paints. Prepare includes startup, replay, encryption and self-check. Finish verifies the built-in signature and completes the ballot. These times exclude signing on the device.</p>
<p>Run 3 tests for the median of each step. The report gives minimum, median and maximum times in milliseconds. Total runs from starting Display through checking the completed bytes. It includes time between steps. Only a complete set of three matches produces a report.</p>
<pre></pre></details>
<footer>Format 2 · Synthetic data only</footer>
</main><script>${script}</script></body></html>\n`;
mkdirSync("build/device", { recursive: true });
writeFileSync("build/device/draft.html", html);
console.log("Generated build/device/draft.html");
