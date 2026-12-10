// Offline test of the disposable, synthetic paired page. Observe the real
// worker transfers, independently of the labels and hashes in its report.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { coreNotices, haclNotices } from "../scripts/web-notices.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, itemsOf, parse, textOf } from "../tests/helpers.ts";
import type { Job } from "./worker.ts";

const count = process.argv[2];
const hacl = process.argv[3];
const digest = /^[0-9a-f]{64}$/;
assert(
  process.argv.length === 4 && (count === "2" || count === "16") && hacl && digest.test(hacl),
  "expected 2 or 16 contests and the HACL* module SHA-256",
);
const portable = createHash("sha256")
  .update(readFileSync("build/wasm/safevote.wasm"))
  .digest("hex");
assert.notEqual(portable, hacl);
const file = pathToFileURL("build/device/seal-hacl-" + count + ".html").href;
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 320, height: 700 },
  });
  let unexpected = 0;
  context.on("request", (request) => {
    if (request.url() !== file && !request.url().startsWith("blob:")) unexpected++;
  });
  const page = await context.newPage();
  page.on("pageerror", () => unexpected++);
  page.on("console", () => unexpected++);
  page.on("websocket", () => unexpected++);
  let workerCount = 0;
  page.on("worker", () => workerCount++);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  let expectedBody: string | undefined;
  async function trial(first: "portable" | "hacl", interrupt: "failure" | "hide" | null = null) {
    const baseline = workerCount;
    await page.goto(file);
    const buttons = [
      page.getByRole("button", { name: "Portable first", exact: true }),
      page.getByRole("button", { name: "HACL* first", exact: true }),
    ] as const;
    for (const button of buttons) assert(await button.isEnabled());
    assert.equal(await page.locator("input,textarea,select,form,[contenteditable]").count(), 0);
    assert(
      await page
        .getByText(
          "HACL* browser comparison. Synthetic ballots only. Never use this page to vote.",
          { exact: true },
        )
        .isVisible(),
    );
    const notices = await page.locator(".licenses").textContent();
    for (const name of [...coreNotices, ...haclNotices])
      assert(
        notices?.includes(
          name + "\n" + readFileSync("build/wasm-hacl/" + name, "utf8").replaceAll("\r\n", "\n"),
        ),
      );
    const report = page.locator("pre");
    const rows = page.locator("tbody tr");
    assert.equal(await rows.count(), 0);
    assert.equal(await report.textContent(), "");
    assert(await fits());
    const probe = await page.evaluateHandle((action) => {
      const original = Reflect.get(crypto, "getRandomValues");
      const modules: Uint8Array<ArrayBuffer>[] = [];
      const bodies: Uint8Array<ArrayBuffer>[] = [];
      const kinds: string[] = [];
      const active = new Set<Worker>();
      const peaks: number[] = [];
      let premature = false;
      let injected = false;
      globalThis.Worker = class extends Worker {
        constructor(url: URL | string, options?: WorkerOptions) {
          super(url, options);
          active.add(this);
          this.addEventListener("message", (event: MessageEvent<{ linearBytes: number }>) => {
            peaks.push(event.data.linearBytes);
          });
        }
        override terminate() {
          active.delete(this);
          super.terminate();
        }
        override postMessage(job: Job, options?: Transferable[] | StructuredSerializeOptions) {
          if (document.querySelector("pre")?.textContent || document.querySelector("tbody tr"))
            premature = true;
          // Fail the second seal only after the first full seal and proof check.
          if (action === "failure" && modules.length === 2) {
            injected = true;
            throw Error("second-backend-disabled");
          }
          modules.push(new Uint8Array(job.wasm));
          kinds.push(job.operation.kind);
          if (job.operation.kind === "check-body") {
            const input: unknown = JSON.parse(new TextDecoder().decode(job.operation.input));
            if (!Array.isArray(input) || input.length !== 4) throw Error("check request");
            bodies.push(new TextEncoder().encode(JSON.stringify(input[3])));
          }
          if (Array.isArray(options)) super.postMessage(job, options);
          else super.postMessage(job, options);
          if (action === "hide" && modules.length === 2) {
            injected = true;
            // A brief background transition during the first proof check
            // must invalidate the pair even if the tab becomes visible again.
            Object.defineProperty(document, "hidden", { configurable: true, value: true });
            Object.defineProperty(document, "visibilityState", {
              configurable: true,
              value: "hidden",
            });
            document.dispatchEvent(new Event("visibilitychange"));
            Reflect.deleteProperty(document, "hidden");
            Reflect.deleteProperty(document, "visibilityState");
            document.dispatchEvent(new Event("visibilitychange"));
          }
        }
      };
      const savedWorker = globalThis.Worker;
      const savedCreate = Reflect.get(URL, "createObjectURL");
      return {
        restored: () => globalThis.Worker === savedWorker && URL.createObjectURL === savedCreate,
        peaks,
        original,
        modules,
        bodies,
        kinds,
        active,
        premature: () => premature,
        injected: () => injected,
      };
    }, interrupt);
    await buttons[first === "portable" ? 0 : 1].click();
    for (const button of buttons) assert(await button.isDisabled());
    await page
      .locator("output")
      .filter({ hasText: /^(Matched|Incomplete)/ })
      .waitFor({ timeout: 600000 });
    const status = await page.locator("output").innerText();
    assert.match(status, interrupt ? /^Incomplete/ : /^Matched/);
    for (const button of buttons) assert(await button.isDisabled());
    assert(await fits());
    if (interrupt === "hide")
      await page.waitForFunction(
        (p) => p.active.size === 0 && crypto.getRandomValues === p.original,
        probe,
        { timeout: 600000 },
      );
    const observed = await probe.evaluate(async (p) => {
      const hashes = await Promise.all(
        [...p.modules, ...p.bodies].map(async (bytes) => {
          const sum = await crypto.subtle.digest("SHA-256", bytes);
          return Array.from(new Uint8Array(sum), (byte) => byte.toString(16).padStart(2, "0")).join(
            "",
          );
        }),
      );
      return {
        peaks: p.peaks,
        injected: p.injected(),
        restored: crypto.getRandomValues === p.original && p.restored(),
        premature: p.premature(),
        active: p.active.size,
        modules: hashes.slice(0, p.modules.length),
        bodies: hashes.slice(p.modules.length),
        kinds: p.kinds,
      };
    });
    await probe.dispose();
    assert.equal(observed.injected, interrupt !== null);
    assert(observed.restored && !observed.premature);
    assert.equal(observed.active, 0);
    const order = first === "portable" ? ["portable", "hacl"] : ["hacl", "portable"];
    const completed = interrupt ? order.slice(0, 1) : order;
    assert.deepEqual(
      observed.modules,
      completed.flatMap((backend) =>
        backend === "portable" ? [portable, portable] : [hacl, hacl],
      ),
    );
    assert.deepEqual(
      observed.kinds,
      completed.flatMap(() => ["seal", "check-body"]),
    );
    if (interrupt) {
      assert.match(await page.locator("output").innerText(), /^Incomplete/);
      assert.equal(await rows.count(), 0);
      assert(await page.locator("table").isHidden());
      assert.equal(await report.textContent(), "");
      assert.deepEqual(
        observed.bodies,
        completed.map(() => expectedBody),
      );
      return;
    }
    assert.equal(workerCount - baseline, 4);
    assert(await page.locator("table").isVisible());
    assert.equal(await rows.count(), 2);
    await page.getByText("Measurement data", { exact: true }).click();
    assert(await report.isVisible());
    assert(await fits());
    const result = fieldsOf(parse((await report.textContent()) ?? ""));
    assert.deepEqual(Object.keys(result).toSorted(), [
      "choices",
      "columns",
      "contests",
      "fixture",
      "haclSha256",
      "nativeBodySha256",
      "portableSha256",
      "samples",
    ]);
    assert.equal(result["fixture"], "seal-hacl");
    assert.equal(result["contests"], Number(count));
    assert.equal(result["choices"], 2);
    assert.equal(result["columns"], Number(count) * 3);
    assert.equal(result["portableSha256"], portable);
    assert.equal(result["haclSha256"], hacl);
    const body = textOf(result["nativeBodySha256"]);
    assert.match(body, digest);
    expectedBody ??= body;
    assert.equal(body, expectedBody);
    assert.deepEqual(observed.bodies, [body, body]);
    const samples = itemsOf(result["samples"]).map(fieldsOf);
    assert.deepEqual(
      samples.map((s) => s["backend"]),
      order,
    );
    assert.deepEqual(
      observed.peaks,
      samples.flatMap((s) => [s["sealPeakLinearBytes"], s["checkPeakLinearBytes"]]),
    );
    for (const sample of samples) {
      assert.deepEqual(Object.keys(sample).toSorted(), [
        "backend",
        "checkMs",
        "checkPeakLinearBytes",
        "nativeMatch",
        "sealMs",
        "sealPeakLinearBytes",
        "totalMs",
      ]);
      assert.equal(sample["nativeMatch"], true);
      for (const peak of [sample["sealPeakLinearBytes"], sample["checkPeakLinearBytes"]])
        assert(
          typeof peak === "number" && Number.isSafeInteger(peak) && peak > 0 && peak % 65536 === 0,
        );
      const { sealMs, checkMs, totalMs } = sample;
      assert(typeof sealMs === "number" && Number.isFinite(sealMs) && sealMs > 0);
      assert(typeof checkMs === "number" && Number.isFinite(checkMs) && checkMs > 0);
      assert(typeof totalMs === "number" && Math.abs(totalMs - sealMs - checkMs) <= 1);
    }
  }
  await trial("portable");
  if (count === "2") await trial("hacl");
  await trial("portable", "failure");
  if (count === "2") await trial("portable", "hide");
  assert.equal(unexpected, 0);
  console.log(
    chosenEngine(),
    count,
    "contests, paired seal, check and second-backend failure passed",
  );
} finally {
  await browser.close();
}
