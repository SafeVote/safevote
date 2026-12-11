// Exercise the shipped synthetic page from disk. Count unexpected activity
// without forwarding console arguments, URLs or any draft bytes to test logs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, itemsOf, parse } from "../tests/helpers.ts";
import { instantiate as loadReactor } from "./reactor.ts";
import { checkPairs } from "./test-draft-pairs.ts";

declare global {
  interface Window {
    draftProbe: { started: number; stopped: number; forbidden: number };
    omitMeasurement?: boolean;
    interruptFinish?: { linearBytes: number; cancelToTerminateMs: number };
  }
}

// Prefix just the interrupted run's worker source. Signal at the actual
// Wasm call boundary, after the review matched and the finish arguments
// reached linear memory. Never send a pointer, input or result to the probe.
function observeFinish(): void {
  const post: (message: object) => void = self.postMessage.bind(self);
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- Serialized into the worker.
  const callable = (f: unknown): f is (...args: number[]) => unknown => typeof f === "function";
  const instantiate = WebAssembly.instantiate;
  Object.defineProperty(WebAssembly, "instantiate", {
    value: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const { exports } = await instantiate(module, imports);
      const finish = exports["draft_finish"];
      const memory = exports["memory"];
      if (!callable(finish) || !(memory instanceof WebAssembly.Memory))
        throw Error("missing-draft");
      return {
        exports: {
          ...exports,
          draft_finish(...args: number[]) {
            post({ finishLinearBytes: memory.buffer.byteLength });
            return finish(...args);
          },
        },
      };
    },
  });
}

const paired = process.argv[2] === "--paired";
assert(process.argv.length === (paired ? 3 : 2));
const file = pathToFileURL(
  paired ? "build/device/draft-pair.html" : "build/device/draft.html",
).href;
const installed = readFileSync("build/wasm/draft.wasm");
const digest = createHash("sha256").update(installed).digest("hex");
// Read the initial memory independently from the exact installed module.
const memory = (await loadReactor(installed))["memory"];
assert(memory instanceof WebAssembly.Memory);
const initial = memory.buffer.byteLength;
function checkMemory(value: unknown, count: number, atFinish: number) {
  const samples = itemsOf(value);
  assert.equal(samples.length, count);
  for (const sample of samples) {
    const sizes = fieldsOf(sample);
    assert.deepEqual(Object.keys(sizes).toSorted(), [
      "display",
      "finish",
      "highWater",
      "initial",
      "prepare",
    ]);
    assert.equal(sizes["initial"], initial);
    const bytes = (name: string) => {
      const size = sizes[name];
      assert(
        typeof size === "number" &&
          size >= initial &&
          size <= 256 * 1024 * 1024 &&
          size % 65536 === 0,
      );
      return size;
    };
    // Compare the completed measurement with the separate interrupted run
    // of the same fixed fixture, sampled just before entering draft_finish.
    assert(bytes("finish") >= atFinish);
    assert(bytes("finish") >= bytes("prepare"));
    assert.equal(bytes("highWater"), Math.max(bytes("display"), bytes("finish")));
  }
}
const browser = await launchBrowser(process.env["CHROMIUM"]);
async function check() {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 320, height: 720 },
  });
  let unexpected = 0;
  context.on("request", (request) => {
    if (request.url() !== file && !request.url().startsWith("blob:")) unexpected++;
  });
  const page = await context.newPage();
  page.on("console", () => unexpected++);
  page.on("pageerror", () => unexpected++);
  page.on("websocket", () => unexpected++);
  await page.addInitScript((observe) => {
    const probe = { started: 0, stopped: 0, forbidden: 0 };
    window.draftProbe = probe;
    // Detect attempted use even if permission would be denied or a write
    // subsequently cleared. No camera, persisted state or account is needed.
    for (const [target, keys] of [
      [window, ["localStorage", "sessionStorage", "indexedDB", "caches"]],
      [navigator, ["storage", "mediaDevices", "getUserMedia", "webkitGetUserMedia"]],
      [document, ["cookie"]],
    ] as const) {
      for (const key of keys) {
        const deny = () => {
          probe.forbidden++;
          throw Error("unexpected device API");
        };
        Object.defineProperty(target, key, { get: deny, set: deny });
      }
    }
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) =>
      window.interruptFinish && blob instanceof Blob && blob.type === "text/javascript"
        ? create(new Blob(["(", observe, ")();\n", blob], { type: blob.type }))
        : create(blob);
    globalThis.Worker = class extends Worker {
      private stoppedAt = -1;
      constructor(url: URL | string, options?: WorkerOptions) {
        super(url, options);
        probe.started++;
        if (window.omitMeasurement)
          this.addEventListener("message", ({ data }: MessageEvent<{ linear?: number }>) => {
            delete data.linear;
          });
        const sample = window.interruptFinish;
        if (!sample) return;
        this.addEventListener("message", (event: MessageEvent<{ finishLinearBytes?: number }>) => {
          const bytes = event.data?.finishLinearBytes;
          if (!bytes) return;
          event.stopImmediatePropagation();
          const start = performance.now();
          document.querySelector<HTMLButtonElement>("#cancel")?.click();
          sample.linearBytes = bytes;
          sample.cancelToTerminateMs = this.stoppedAt - start;
        });
      }
      override terminate() {
        probe.stopped++;
        super.terminate();
        this.stoppedAt = performance.now();
      }
    };
  }, observeFinish.toString());
  await page.goto(file);
  const run = page.locator("#run");
  const repeat = page.locator("#repeat");
  const cancel = page.locator("#cancel");
  const report = page.locator("pre");
  const ballot = page.locator("#ballot");
  const phases = ["presenting", "preparing", "finishing"];
  const timers = ["#present-time", "#begin-time", "#finish-time"];
  async function state(value: string, trials = 1) {
    const output = page.locator(`output[data-state="${value}"], output[data-state="failed"]`);
    // Each real worker operation has its own ten-minute deadline.
    const completed = value === "passed" ? phases.length : Math.max(0, phases.indexOf(value));
    const timeout = 10_000 + ((trials - 1) * phases.length + completed) * 600_000;
    await output.waitFor({ timeout });
    assert.equal(await output.getAttribute("data-state"), value);
    const busy = phases.includes(value);
    assert.equal(await run.isDisabled(), busy);
    assert.equal(await repeat.isDisabled(), busy);
    assert.equal(await cancel.isEnabled(), busy);
    if (value !== "passed") assert((await report.textContent()) === "", "unexpected draft output");
    for (const [i, id] of timers.entries()) {
      const elapsed = await page.locator(id).textContent();
      if (i < completed) assert(elapsed && elapsed !== "—", "missing phase timing");
      else assert.equal(elapsed, "—");
    }
    if (completed === 0) {
      assert(await ballot.isHidden());
      assert(await ballot.evaluate((element) => !element.hasChildNodes()), "stale ballot");
    } else {
      assert(await ballot.isVisible());
      assert.equal(await ballot.locator("h2").innerText(), "Example");
      assert.equal(await ballot.locator("h3").innerText(), "Corrected measure");
      assert(await ballot.getByText("Choose up to 1", { exact: true }).isVisible());
      assert.deepEqual(await ballot.locator("li").allInnerTexts(), ["no", "yes"]);
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await state("ready");
  assert.equal(
    await page.locator("input, form, textarea, select, a, [contenteditable]").count(),
    0,
  );
  if (paired) {
    await checkPairs(page, digest);
    assert.equal(unexpected, 0);
    console.log(chosenEngine(), "offline draft arithmetic pairs, cancellation and report passed");
    return;
  }
  // Presentation has a dedicated worker. Preparation and finish share
  // the second worker so the private draft stays inside its session.
  for (const [i, phase] of phases.entries()) {
    await run.click();
    await state(phase);
    await page.waitForFunction(() => window.draftProbe.started > window.draftProbe.stopped);
    await cancel.click();
    await state("cancelled");
    const probe = await page.evaluate(() => window.draftProbe);
    assert.equal(probe.started, 1 + 2 * i);
    assert.equal(probe.started, probe.stopped);
  }

  // Simulate foreground loss after rendering. A cache restore must not
  // recover a previous ballot, worker or report.
  await run.click();
  await state("preparing");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await state("cancelled");
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await state("cancelled");

  // A visible phase or worker constructor alone does not show that a
  // reactor got as far as finishing. Cancel on its signal, before a reply.
  const baseline = await page.evaluate(() => {
    window.interruptFinish = { linearBytes: 0, cancelToTerminateMs: -1 };
    return window.draftProbe.started;
  });
  await run.click();
  await page
    .locator("output:is([data-state=cancelled],[data-state=failed],[data-state=passed])")
    .waitFor({ timeout: 1_210_000 });
  await state("cancelled");
  const interrupted = await page.evaluate(() => {
    const sample = window.interruptFinish;
    delete window.interruptFinish;
    return sample;
  });
  assert(interrupted && interrupted.linearBytes > 0 && interrupted.cancelToTerminateMs >= 0);
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: baseline + 2,
    stopped: baseline + 2,
    forbidden: 0,
  });

  // The retry uses two fresh workers with their original sources.
  await run.click();
  for (const phase of phases) await state(phase);
  await state("passed");
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: baseline + 4,
    stopped: baseline + 4,
    forbidden: 0,
  });
  await page.locator("summary").click();
  assert(await report.isVisible());
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const result = fieldsOf(parse((await report.textContent()) ?? ""));
  assert.deepEqual(Object.keys(result).toSorted(), [
    "beginMs",
    "finishMs",
    "fixture",
    "linearBytes",
    "matched",
    "presentMs",
    "wasmSha256",
  ]);
  assert.equal(result["fixture"], "synthetic-draft");
  assert.equal(result["wasmSha256"], digest);
  assert.equal(result["matched"], true);
  checkMemory(result["linearBytes"], 1, interrupted.linearBytes);
  for (const key of ["presentMs", "beginMs", "finishMs"]) {
    const ms = result[key];
    assert(typeof ms === "number" && Number.isFinite(ms) && ms > 0);
  }

  await page.evaluate(() => document.dispatchEvent(new Event("freeze")));
  await state("ready");

  // After one complete run, cancelling or leaving the foreground in
  // the second run must discard that first sample and all partial timings.
  for (const interrupt of ["cancel", "pagehide"]) {
    const start = await page.evaluate(() => window.draftProbe.started);
    await repeat.click();
    // The fourth worker prepares the second trial. Observe it independently
    // of translated progress text.
    await page.waitForFunction(
      (offset) =>
        window.draftProbe.started >= offset + 4 ||
        document.querySelector("output[data-state=failed]") !== null,
      start,
      { timeout: 2_410_000 },
    );
    await state("preparing");
    if (interrupt === "cancel") await cancel.click();
    else await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await state("cancelled");
    const probe = await page.evaluate(() => window.draftProbe);
    assert.equal(probe.started, probe.stopped);
  }

  const before = await page.evaluate(() => window.draftProbe.started);
  await repeat.click();
  await state("passed", 3);
  const summary = fieldsOf(parse((await report.textContent()) ?? ""));
  assert.deepEqual(Object.keys(summary).toSorted(), [
    "beginMs",
    "finishMs",
    "fixture",
    "linearBytes",
    "matched",
    "presentMs",
    "totalMs",
    "trials",
    "wasmSha256",
  ]);
  assert.equal(summary["trials"], 3);
  assert.equal(summary["matched"], true);
  checkMemory(summary["linearBytes"], 3, interrupted.linearBytes);
  assert.equal(summary["fixture"], "synthetic-draft");
  assert.equal(summary["wasmSha256"], digest);
  for (const [i, key] of ["presentMs", "beginMs", "finishMs", "totalMs"].entries()) {
    const range = fieldsOf(summary[key]);
    assert.deepEqual(Object.keys(range).toSorted(), ["max", "median", "min"]);
    const { min, median, max } = range;
    assert(typeof min === "number" && min > 0 && Number.isSafeInteger(min));
    assert(typeof median === "number" && median >= min && Number.isSafeInteger(median));
    assert(typeof max === "number" && max >= median && Number.isSafeInteger(max));
    const value = (median / 1000).toFixed(2) + " s";
    const timer = timers[i];
    if (timer) assert.equal(await page.locator(timer).textContent(), value);
    else assert((await page.locator("output").innerText()).includes(value));
  }
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: before + 6,
    stopped: before + 6,
    forbidden: 0,
  });
  await page.evaluate(() => document.dispatchEvent(new Event("freeze")));
  await state("ready");

  // A valid ballot response alone must not yield a partial or stale report.
  await page.evaluate(() => {
    window.omitMeasurement = true;
  });
  await run.click();
  await state("failed", 2);
  await page.evaluate(() => {
    delete window.omitMeasurement;
  });
  // A second success must also disappear if a subsequent worker cannot start.
  await run.click();
  await state("passed");
  await page.evaluate(() => {
    // Fail to start the second presentation after a full first trial.
    let remaining = 2;
    globalThis.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (remaining-- <= 0) throw Error("worker-disabled");
        super(url, options);
      }
    };
  });
  await repeat.click();
  await state("failed", 2);
  await run.click();
  await state("failed");
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: before + 11,
    stopped: before + 11,
    forbidden: 0,
  });
  assert.equal(unexpected, 0);
  console.log(
    chosenEngine(),
    "offline draft cancellation, exact retry and three-trial measurements passed",
    interrupted,
  );
}
try {
  await check();
} finally {
  await browser.close();
}
