// One self-contained synthetic comparison. No voter inputs or outbound requests.
import { createHash } from "node:crypto";

interface Info {
  contests: number;
  choices: number;
  columns: number;
  portableSha256: string;
  haclSha256: string;
  nativeBodySha256: string;
}

type Backend = "portable" | "hacl";
interface Measurement {
  sealMs: number;
  checkMs: number;
  totalMs: number;
  sealPeakLinearBytes: number;
  checkPeakLinearBytes: number;
}

// Serialized into the page. Keep every dependency inside this function.
function install(info: Info, run: (backend: Backend) => Promise<Measurement>): void {
  const buttons = [...document.querySelectorAll("button")];
  const status = document.querySelector("output");
  const result = document.querySelector("pre");
  const rows = document.querySelector("tbody");
  const table = document.querySelector("table");
  if (!status || !result || !rows || !table || buttons.length !== 2)
    throw Error("missing controls");
  const labels = { portable: "Portable", hacl: "HACL*" };
  let started = false;
  async function compare(order: Backend[]): Promise<void> {
    if (started || !status || !result || !rows || !table) return;
    started = true;
    for (const button of buttons) button.disabled = true;
    let interrupted = document.hidden;
    const stop = () => {
      interrupted = true;
      status.textContent = "Incomplete test. Keep this page in front and reload to try again.";
    };
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("pagehide", stop);
    try {
      const samples = [];
      for (const backend of order) {
        if (interrupted) return;
        status.textContent = "Testing " + labels[backend] + " · " + (samples.length + 1) + " of 2…";
        const sample = await run(backend);
        if (interrupted || document.hidden) return stop();
        samples.push({ backend, ...sample, nativeMatch: true });
      }
      // Publish only a complete pair. Never include the marks, draws or ballot.
      for (const sample of samples) {
        const row = rows.insertRow();
        const name = document.createElement("th");
        name.scope = "row";
        name.textContent = labels[sample.backend];
        row.append(name);
        for (const ms of [sample.sealMs, sample.checkMs, sample.totalMs])
          row.insertCell().textContent = (ms / 1000).toFixed(2);
        const peak = Math.max(sample.sealPeakLinearBytes, sample.checkPeakLinearBytes);
        row.insertCell().textContent = (peak / 1048576).toFixed(1);
      }
      result.textContent = JSON.stringify({ fixture: "seal-hacl", ...info, samples }, null, 2);
      table.hidden = false;
      status.textContent = "Matched native Lean on both runs. Reload to reverse the order.";
    } catch {
      status.textContent = "Incomplete test. No verified comparison. Reload to try again.";
    } finally {
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("pagehide", stop);
    }
  }
  for (const [i, button] of buttons.entries()) {
    button.addEventListener(
      "click",
      () => void compare(i ? ["hacl", "portable"] : ["portable", "hacl"]),
    );
    button.disabled = false;
  }
  status.textContent = "Ready.";
}

export function sealPairPage(bundle: string, runner: string, info: Info, notices: string): string {
  const script =
    bundle + "\n;(" + install.toString() + ")(" + JSON.stringify(info) + "," + runner + ");";
  if (/<\/script/i.test(script)) throw Error("unexpected closing tag in device script");
  const digest = createHash("sha256").update(script).digest("base64");
  const licenses = notices.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>SafeVote · Compare ballot preparation</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f9f7;color:#103f39;font:1rem/1.5 system-ui}
main{max-width:38rem;margin:auto;padding:clamp(1rem,4vw,2.5rem)}header{font-weight:700;color:#146957}
h1{font-size:clamp(1.8rem,6vw,2.5rem);letter-spacing:-.04em;line-height:1.08;margin:1.5rem 0 .6rem}
section{margin:1.4rem 0;padding:1rem;background:white;border:1px solid #c8dfd5;border-radius:.8rem}
p{margin:.65rem 0}button{cursor:pointer;font:inherit;font-weight:650;color:white;background:#10493e;padding:.8rem .6rem;border:0;border-radius:.5rem}
button:disabled{background:#526c65;cursor:default}button:focus-visible,summary:focus-visible{outline:3px solid #ad6200;outline-offset:3px}
nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(8.5rem,1fr));gap:.6rem;margin:1rem 0}
output{display:block;font-weight:600}table{width:100%;font-size:clamp(.75rem,3vw,1rem);text-align:right;border-collapse:collapse;font-variant-numeric:tabular-nums}
caption{text-align:left;padding:.8rem 0 .4rem}th:first-child{text-align:left}td,th{padding:.45rem .08rem;border-bottom:1px solid #c8dfd5}
details{border-top:1px solid #c8dfd5;padding:.8rem 0}summary{cursor:pointer;font-weight:600}
pre,.licenses{white-space:pre-wrap;overflow-wrap:anywhere;font:.8rem/1.5 monospace}
</style></head><body><main><header>SafeVote · Developer tools</header>
<h1>Compare ballot preparation</h1>
<p><strong>${info.contests} contests · ${info.columns} encrypted selections</strong></p>
<p>HACL* browser comparison. Synthetic ballots only. Never use this page to vote.</p>
<section><strong>Choose the first run</strong>
<p>Both builds will seal and check the same test ballot. Keep the page in front until both finish. Results stay on this device.</p>
<nav aria-label="Test order"><button disabled>Portable first</button><button disabled>HACL* first</button></nav>
<output aria-live="polite">Loading the offline test…</output>
<table hidden><caption>Time in seconds · peak Wasm memory in MiB</caption>
<thead><tr><th>Build</th><th>Seal</th><th>Check</th><th>Total</th><th>MiB</th></tr></thead><tbody></tbody></table>
</section><details><summary>Measurement data</summary><p>Memory is the larger worker’s linear capacity. It excludes browser and process overhead.</p><pre></pre></details>
<details><summary>Software notices</summary><div class="licenses">${licenses}</div></details>
</main><script>${script}</script></body></html>\n`;
}
