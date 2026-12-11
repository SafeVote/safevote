// Exercise a generated file with real workers, networking disabled and a narrow viewport.
// SV_ENGINE=webkit node wasm/test-tally-device.ts [ballots]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";
import { instantiate } from "./reactor.ts";
import type { Job } from "./format2-worker.ts";

declare global {
  interface Window {
    tallyProbe: {
      wasm: Promise<string>;
      workload?: Promise<string>;
      bytes?: number;
      samples: number[];
      refused?: boolean;
    };
    tallyFault?: "tally" | "agreement" | "missing";
  }
}

const size = process.argv[2] ?? "4";
assert(
  process.argv.length <= 3 && /^[1-9][0-9]?$/.test(size) && Number(size) <= 64,
  "Usage: node wasm/test-tally-device.ts [1–64]",
);
const file = pathToFileURL("build/device/tally-" + size + ".html").href;
const installed = readFileSync("build/wasm/format2.wasm");
const digest = createHash("sha256").update(installed).digest("hex");
const memory = (await instantiate(installed))["memory"];
assert(memory instanceof WebAssembly.Memory);
const initial = memory.buffer.byteLength;
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 320, height: 720 },
  });
  const external: string[] = [];
  context.on("request", (request) => {
    if (request.url() !== file && !request.url().startsWith("blob:")) external.push(request.url());
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Independently hash what the page actually sends, before the worker
  // takes ownership of each buffer. A new worker must supply fresh evidence.
  await page.addInitScript(() => {
    const { subtle } = crypto;
    async function hash(bytes: Uint8Array<ArrayBuffer>) {
      const sum = await subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    globalThis.Worker = class extends Worker {
      constructor(url: URL | string, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener(
          "message",
          ({ data }: MessageEvent<{ linear?: number; value: unknown }>) => {
            if (data?.linear) window.tallyProbe.samples.push(data.linear);
            if (window.tallyFault === "missing" && data?.value === "ready") delete data.linear;
            if (
              data?.value instanceof Uint8Array &&
              new TextDecoder().decode(data.value.subarray(0, 7)) === "refuse "
            )
              window.tallyProbe.refused = true;
          },
        );
      }
      override postMessage(
        message: { job: Job },
        options: Transferable[] | StructuredSerializeOptions = [],
      ) {
        const { job } = message;
        if (job.kind === "init") window.tallyProbe = { wasm: hash(job.binary), samples: [] };
        if ((job.kind === "tally" || job.kind === "agreement") && window.tallyFault === job.kind)
          job.bytes[0] = (job.bytes[0] ?? 0) ^ 1;
        if (job.kind === "tally") {
          window.tallyProbe.workload = hash(job.bytes);
          window.tallyProbe.bytes = job.bytes.length - 64;
        }
        super.postMessage(message, Array.isArray(options) ? options : (options.transfer ?? []));
      }
    };
  });
  await page.goto(file);
  const run = page.getByRole("button", { name: "Run test" });
  const cancel = page.getByRole("button", { name: "Cancel" });
  const compare = page.getByRole("checkbox");
  const output = page.locator("output");
  const result = page.locator("pre");
  assert.equal(await output.innerText(), "Ready.");
  assert((await run.isEnabled()) && (await cancel.isDisabled()) && !(await compare.isChecked()));
  assert.equal(
    await page.locator("input:not([type=checkbox]), form, textarea, select, a").count(),
    0,
  );

  // Cancelling an in-progress verification must allow a fresh trial.
  await run.click();
  await page.getByText(/^Verifying the signed tally/).waitFor();
  assert((await run.isDisabled()) && (await compare.isDisabled()));
  await cancel.click();
  await page.getByText(/^Cancelled/).waitFor();
  assert.equal(await result.textContent(), "");
  assert((await run.isEnabled()) && (await cancel.isDisabled()));

  // A refused verification or a missing startup measurement must not
  // publish a partial report, even after a successful tally.
  for (const fault of ["tally", "agreement", "missing"] as const) {
    await page.evaluate((value) => {
      window.tallyFault = value;
    }, fault);
    await compare.setChecked(fault === "agreement");
    await run.click();
    await page
      .getByText(fault === "missing" ? /^Incomplete test/ : /^The result differed/)
      .waitFor({ timeout: 1_810_000 });
    if (fault !== "missing") assert(await page.evaluate(() => window.tallyProbe.refused));
    assert.equal(await result.textContent(), "");
    assert(await run.isEnabled());
  }
  await page.evaluate(() => {
    delete window.tallyFault;
  });
  for (const withPair of [false, true]) {
    await compare.setChecked(withPair);
    await run.click();
    await page.waitForFunction(
      () => !document.querySelector<HTMLButtonElement>("#run")?.disabled,
      undefined,
      { timeout: 1_810_000 },
    );
    assert.match(await output.innerText(), /^Matched native Lean/);
    const report = fieldsOf(parse(await result.innerText()));
    assert.equal(report["fixture"], "synthetic-svt1");
    const probe = await page.evaluate(async () => ({
      wasm: await window.tallyProbe.wasm,
      workload: await window.tallyProbe.workload,
      bytes: window.tallyProbe.bytes,
      samples: window.tallyProbe.samples,
    }));
    const [ready, tally, agreement] = probe.samples;
    assert.equal(probe.samples.length, withPair ? 3 : 2);
    assert(ready && tally && ready >= initial && tally >= ready);
    if (withPair) assert(agreement && agreement >= tally);
    for (const bytes of probe.samples) assert(bytes % 65536 === 0 && bytes <= 256 * 1024 * 1024);
    assert.deepEqual(report["linearBytes"], {
      initial,
      ready,
      tally,
      ...(withPair ? { agreement } : {}),
      highWater: Math.max(...probe.samples),
    });
    assert.equal(probe.wasm, digest);
    assert(probe.workload && probe.bytes && probe.bytes > 0);
    assert.equal(report["wasmSha256"], digest);
    assert.equal(report["workloadSha256"], probe.workload);
    assert.equal(report["evidenceBytes"], probe.bytes);
    assert.equal(report["ballots"], Number(size));
    assert.equal(report["nativeMatch"], true);
    assert.equal(report["timeoutMs"], 600000);
    assert.equal(report["defaultTimeoutMs"], 30000);
    assert(Number(report["verifyMs"]) > 0 && Number(report["initMs"]) >= 0);
    assert.equal("agreementMs" in report, withPair);
    if (withPair) assert(Number(report["agreementMs"]) > 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log(chosenEngine(), size, await output.innerText());
  }

  // Stop the second operation. A completed first operation is not a complete trial.
  await run.click();
  await page.getByText(/^Checking two copies/).waitFor({ timeout: 1_210_000 });
  await cancel.click();
  await page.getByText(/^Cancelled/).waitFor();
  assert.equal(await result.textContent(), "");

  // A stalled worker has a per-operation deadline. Skip the wait, keeping
  // the page's own timer and cancellation path intact.
  await page.clock.install();
  await page.evaluate(() => {
    globalThis.Worker = class extends Worker {
      override postMessage(): void {}
    };
  });
  await run.click();
  await page.clock.fastForward(600001);
  await page.getByText(/^Timed out/).waitFor({ timeout: 5000 });
  assert.equal(await result.textContent(), "");

  // Force worker startup failure without changing the generated page or artifact.
  await page.evaluate(() => {
    globalThis.Worker = new Proxy(Worker, {
      construct() {
        throw Error("worker-disabled");
      },
    });
  });
  await run.click();
  await page.getByText(/^Incomplete test/).waitFor();
  assert.equal(await result.textContent(), "");
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
