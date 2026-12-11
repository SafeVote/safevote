// Generate a self-contained, synthetic timing test. Only the checked-in
// public fixture is used. The page accepts no data and makes no requests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { draftFixture } from "../tests/draft-fixture.ts";
import { item } from "../tests/helpers.ts";
import { pairedBinaries, testBinary } from "./test-binary.ts";
import type { Sample } from "./draft-page.ts";

async function bundle(name: string) {
  const output = await build({
    entryPoints: ["wasm/" + name + ".ts"],
    write: false,
    bundle: true,
    format: "iife",
    target: "es2022",
    globalName: "PrivateDraft",
  });
  return item(output.outputFiles, 0).text;
}
const paired = process.argv[2] === "--paired";
assert(process.argv.length === (paired ? 3 : 2), "Usage: node wasm/draft-device.ts [--paired]");
const pair = paired ? pairedBinaries("draft") : undefined;
const wasm = pair?.hacl ?? testBinary("draft", "installed");
const f = draftFixture();
const fixture = {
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
const sample: Sample = {
  ...fixture,
  wasm: wasm.toString("base64"),
  wasmSha256: createHash("sha256").update(wasm).digest("hex"),
  thread: (paired ? "" : await bundle("device-memory-thread")) + (await bundle("draft-thread")),
  ...(pair
    ? {
        pair: {
          portable: pair.portable.toString("base64"),
          portableSha256: pair.portableSha256,
          fixtureSha256: createHash("sha256").update(JSON.stringify(fixture)).digest("hex"),
        },
      }
    : {}),
};
const script =
  (await bundle("draft-page")) +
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
section[hidden]{display:none}section{margin:1.5rem 0 1rem;display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem}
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
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{text-align:right;padding:.45rem .25rem;border-bottom:1px solid #bdcec6}th:first-child{text-align:left}caption{font-weight:650;text-align:left}
pre{user-select:all;-webkit-user-select:all;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.83rem}details{margin-top:1rem}summary{cursor:pointer}footer{margin-top:1rem;font-size:.88rem}
</style></head><body><main>
<header><b>✓ SafeVote</b><small>Offline test</small></header>
<h1>${pair ? "Compare two ballot builds" : "Time a test ballot"}</h1>
<p>${pair ? "Each pair runs the same test ballot twice, once with portable arithmetic and once with HACL*. The starting order alternates." : "See how long this device takes to find, prepare and check a ballot after a voter receives a replacement credential."}</p>
<p>The sample election, choices and signature are built in. Nothing is sent or saved. Keep this page in the foreground.</p>
<section aria-label="Elapsed time"><div>Display<strong id="present-time">—</strong></div><div>Prepare<strong id="begin-time">—</strong></div><div>Finish<strong id="finish-time">—</strong></div></section>
<div class="actions"><button id="run" disabled>${pair ? "Run 2 pairs" : "Run test"}</button><button id="repeat" disabled>${pair ? "Run 4 pairs" : "Run 3 tests"}</button><button id="cancel" disabled>Cancel</button></div>
<output data-state="loading" aria-live="polite">Loading…</output>
${pair ? `<table hidden><caption>Median times</caption><thead><tr><th scope="col">Step</th><th scope="col">Portable</th><th scope="col">HACL*</th></tr></thead><tbody></tbody></table>` : ""}
<article id="ballot" aria-label="Sample ballot" hidden></article>
<details><summary>Test details</summary>
<p>Each test starts two new workers on this page. Display checks the election and updates the ballot before the screen paints. Prepare includes startup, replay, encryption and self-check. Finish verifies the built-in signature and completes the ballot. These times exclude signing on the device.</p>
${pair ? `<p>A complete run gives each step and the total in milliseconds for both builds. Total includes time between steps. The report includes the module and fixture hashes and the browser version when available. Use Select report, then copy the text on your device.</p><button id="select-report" hidden>Select report</button>` : `<p>Run 3 tests for the median of each step. The report gives minimum, median and maximum times in milliseconds. Total runs from starting Display through checking the completed bytes. It includes time between steps. Only a complete set of three matches produces a report.</p><p>For each test, <code>linearBytes</code> shows WebAssembly memory in bytes before Lean starts and after each step. Display uses one worker. Prepare and Finish share a second. The high-water mark is the largest capacity of either worker. It includes freed space and excludes JavaScript and other browser memory.</p>`}
<pre tabindex="0" aria-label="Test report"></pre></details>
<footer>Format 2 · Synthetic data only</footer>
</main><script>${script}</script></body></html>\n`;
mkdirSync("build/device", { recursive: true });
const path = pair ? "build/device/draft-pair.html" : "build/device/draft.html";
writeFileSync(path, html);
console.log("Generated", path);
