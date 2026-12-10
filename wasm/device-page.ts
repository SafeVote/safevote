// Developer-only, local synthetic measurements. No server, voter records,
// device identifiers or persistent storage. One click runs exactly one trial.
import { createHash } from "node:crypto";

interface Run {
  complete: { totalMs: number; readyMs: number; peakLinearBytes: number; nativeMatch: boolean };
  cancel: { abortToRejectionMs: number };
  busy: { abortToRejectionMs: number };
}

interface SealRun {
  sealMs: number;
  checkMs: number;
  totalMs: number;
  nativeMatch: boolean;
}
interface Info {
  fixture: string;
  wasmSha256: string;
  backend?: "fixed-base";
  contests?: number;
  choices?: number;
  columns?: number;
}
function install(run: () => Promise<Run | SealRun>, info: Info): void {
  const button = document.querySelector("button");
  const status = document.querySelector("output");
  const result = document.querySelector("pre");
  if (!button || !status || !result) throw Error("missing test controls");
  button.disabled = false;
  status.textContent = "Ready.";
  const start = async (): Promise<void> => {
    button.disabled = true;
    status.textContent =
      info.fixture === "seal" || info.fixture === "seal-fixed"
        ? "Preparing and checking a synthetic ballot…"
        : "Checking the synthetic record and two cancellations…";
    try {
      const report = await run();
      if ("sealMs" in report) {
        status.textContent =
          "Matched native Lean in " +
          (report.totalMs / 1000).toFixed(2) +
          " s. Preparation " +
          report.sealMs +
          " ms. Proof check " +
          report.checkMs +
          " ms.";
      } else {
        const { totalMs, readyMs, peakLinearBytes } = report.complete;
        status.textContent =
          "Matched native Lean in " +
          (totalMs / 1000).toFixed(2) +
          " s. Ready in " +
          Math.round(readyMs) +
          " ms. Peak Wasm memory " +
          (peakLinearBytes / 1048576).toFixed(1) +
          " MiB. Both cancellations passed.";
      }
      result.textContent = JSON.stringify({ ...info, ...report }, null, 2);
    } catch {
      status.textContent =
        "Incomplete test. No verified measurement. Check browser worker support and reload.";
    }
  };
  button.addEventListener("click", () => void start(), { once: true });
}

const literal = (value: object): string => JSON.stringify(value).replaceAll("<", "\\u003c");

export function writeDevicePage(bundle: string, probe: string, input: object, info: Info): string {
  const script =
    bundle +
    "\n;(" +
    install.toString() +
    ")(() => (" +
    probe +
    ")(" +
    literal(input) +
    "), " +
    literal(info) +
    ");";
  if (/<\/script/i.test(script)) throw Error("unexpected closing tag in device script");
  const hash = createHash("sha256").update(script).digest("base64");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>SafeVote · Device test</title>
<style>
body{max-width:38rem;margin:3rem auto;padding:0 1.2rem;font:1.1rem/1.55 system-ui;color:#123f38;background:#f5faf8}
h1{font-size:2rem;line-height:1.15}strong{color:#116653}button{font:inherit;font-weight:650;background:#10493e;color:white;padding:.75rem 1rem;border:none;border-radius:.45rem}
button:disabled{background:#45605b}output,pre{display:block;margin-top:1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.85rem}
</style></head><body><main><strong>SafeVote · Developer tools</strong><h1>${info.fixture === "seal" || info.fixture === "seal-fixed" ? "Test ballot preparation" : "Test a Lean recount"}</h1>
${info.fixture === "seal-fixed" ? `<p><strong>Experimental fixed-base build. Synthetic ballots only. Never use this page to vote.</strong></p><p>${info.contests} contests · ${info.columns} encrypted selections</p>` : ""}
<p>This synthetic election runs on this device. Keep the page open and in the foreground. Results stay here. Reload for a fresh trial.</p>
<button disabled>Run device test</button><output aria-live="polite">Loading the offline test…</output>
<pre></pre></main><script>${script}</script></body></html>\n`;
}
