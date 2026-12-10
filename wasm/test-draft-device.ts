// Exercise the shipped synthetic page from disk. Count unexpected activity
// without forwarding console arguments, URLs or any draft bytes to test logs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";

declare global {
  interface Window {
    draftProbe: { started: number; stopped: number; forbidden: number };
  }
}

const file = pathToFileURL("build/device/draft.html").href;
const digest = createHash("sha256").update(readFileSync("build/wasm/draft.wasm")).digest("hex");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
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
  await page.addInitScript(() => {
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
    globalThis.Worker = class extends Worker {
      constructor(url: URL | string, options?: WorkerOptions) {
        super(url, options);
        probe.started++;
      }
      override terminate() {
        probe.stopped++;
        super.terminate();
      }
    };
  });
  await page.goto(file);
  const run = page.locator("#run");
  const cancel = page.locator("#cancel");
  const report = page.locator("pre");
  async function state(value: string) {
    const output = page.locator(`output[data-state="${value}"], output[data-state="failed"]`);
    // Each real worker operation has its own ten-minute deadline.
    const timeout = value === "passed" ? 1_210_000 : value === "finishing" ? 610_000 : 10_000;
    await output.waitFor({ timeout });
    assert.equal(await output.getAttribute("data-state"), value);
    const busy = value === "preparing" || value === "finishing";
    assert.equal(await run.isDisabled(), busy);
    assert.equal(await cancel.isEnabled(), busy);
    if (value !== "passed") assert((await report.textContent()) === "", "unexpected draft output");
    if (!busy && value !== "passed") {
      for (const id of ["#begin-time", "#finish-time"]) {
        assert.equal(await page.locator(id).textContent(), "—");
      }
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await state("ready");
  assert.equal(
    await page.locator("input, form, textarea, select, a, [contenteditable]").count(),
    0,
  );
  for (const phase of ["preparing", "finishing"]) {
    await run.click();
    await state(phase);
    await page.waitForFunction(() => window.draftProbe.started > window.draftProbe.stopped);
    await cancel.click();
    await state("cancelled");
    const probe = await page.evaluate(() => window.draftProbe);
    assert.equal(probe.started, probe.stopped);
  }

  await run.click();
  await state("passed");
  await page.locator("summary").click();
  assert(await report.isVisible());
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const result = fieldsOf(parse((await report.textContent()) ?? ""));
  assert.deepEqual(Object.keys(result).toSorted(), [
    "beginMs",
    "finishMs",
    "fixture",
    "matched",
    "wasmSha256",
  ]);
  assert.equal(result["fixture"], "synthetic-draft");
  assert.equal(result["wasmSha256"], digest);
  assert.equal(result["matched"], true);
  for (const key of ["beginMs", "finishMs"]) {
    const ms = result[key];
    assert(typeof ms === "number" && Number.isFinite(ms) && ms > 0);
  }

  // Fail closed if a new worker cannot start. The preceding success must
  // disappear, even when initialization fails before a task gets posted.
  await page.evaluate(() => {
    globalThis.Worker = new Proxy(Worker, {
      construct() {
        throw Error("worker-disabled");
      },
    });
  });
  await run.click();
  await state("failed");
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: 3,
    stopped: 3,
    forbidden: 0,
  });
  assert.equal(unexpected, 0);
  console.log(chosenEngine(), "offline draft cancellation and exact synthetic retry passed");
} finally {
  await browser.close();
}
