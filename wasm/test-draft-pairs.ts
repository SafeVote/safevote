import assert from "node:assert/strict";
import type { Page } from "../tests/browser.ts";
import { fieldsOf, itemsOf, parse } from "../tests/helpers.ts";
import { runPairs } from "./draft-pairs.ts";

declare global {
  interface Window {
    moduleHashes: Promise<string>[];
    cancellation?: { state: string | undefined; locked: boolean };
  }
}

// Check both orders twice with deterministic clocks. Neither the raw browser
// token nor extra properties from the host may make it into the report.
async function checkController() {
  const id = {
    haclSha256: "a".repeat(64),
    portableSha256: "b".repeat(64),
    fixtureSha256: "c".repeat(64),
  };
  const signal = new AbortController().signal;
  const seen: string[] = [];
  const report = await runPairs(
    4,
    id,
    "PrivateModel Version/18.2 Mobile/999 Safari/605.1",
    signal,
    (backend, i) => {
      seen.push(backend);
      return Promise.resolve({
        presentMs: i,
        beginMs: i + 1,
        finishMs: i + 2,
        totalMs: 10 + i,
        secret: "private canary",
      });
    },
  );
  assert.deepEqual(seen, [
    "portable",
    "hacl",
    "hacl",
    "portable",
    "portable",
    "hacl",
    "hacl",
    "portable",
  ]);
  assert.equal(report.medians.portable.presentMs, 3.5);
  assert.equal(report.medians.hacl.totalMs, 13.5);
  assert.deepEqual(report.browser, { product: "Safari", version: "18.2" });
  assert(!JSON.stringify(report).toLowerCase().includes("private"));
  await assert.rejects(
    runPairs(2, { ...id, portableSha256: id.haclSha256 }, "", signal, () => assert.fail()),
    /invalid-comparison/,
  );
}

export async function checkPairs(page: Page, installed: string): Promise<void> {
  await checkController();
  const output = page.locator("output");
  const report = page.locator("pre");
  const table = page.locator("table");
  const run = page.getByRole("button", { name: "Run 2 pairs" });
  const longer = page.getByRole("button", { name: "Run 4 pairs" });
  // Independently hash the module handed to each worker. Ignore every
  // other argument, especially the synthetic review and signature.
  await page.evaluate(() => {
    window.moduleHashes = [];
    globalThis.Worker = class extends Worker {
      override postMessage(message: unknown, args?: StructuredSerializeOptions | Transferable[]) {
        if (
          message &&
          typeof message === "object" &&
          "binary" in message &&
          message.binary instanceof Uint8Array
        ) {
          window.moduleHashes.push(
            crypto.subtle
              .digest("SHA-256", message.binary.slice())
              .then((bytes) =>
                Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join(""),
              ),
          );
        }
        super.postMessage(message, Array.isArray(args) ? { transfer: args } : args);
        // Cancel before a fast fifth worker can send a reply between Playwright calls.
        if (window.draftProbe.started === 5 && !window.cancellation) {
          queueMicrotask(() => {
            window.cancellation = {
              state: document.querySelector("output")?.dataset["state"],
              locked: document.querySelectorAll("#run:disabled, #repeat:disabled").length === 2,
            };
            document.querySelector<HTMLButtonElement>("#cancel")?.click();
          });
        }
      }
    };
  });
  await longer.click();
  await page
    .locator("output:is([data-state=cancelled],[data-state=failed])")
    .waitFor({ timeout: 3_610_000 });
  assert.equal(await output.getAttribute("data-state"), "cancelled");
  assert.deepEqual(await page.evaluate(() => window.cancellation), {
    state: "presenting",
    locked: true,
  });
  assert.equal(await report.textContent(), "");
  assert(await table.isHidden());
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: 5,
    stopped: 5,
    forbidden: 0,
  });
  await page.evaluate(() => {
    window.moduleHashes = [];
  });
  await run.click();
  await page
    .locator("output:is([data-state=passed],[data-state=failed])")
    .waitFor({ timeout: 7_210_000 });
  assert.equal(await output.getAttribute("data-state"), "passed");
  assert.deepEqual(await page.evaluate(() => window.draftProbe), {
    started: 13,
    stopped: 13,
    forbidden: 0,
  });
  await page.locator("summary").click();
  assert(await report.isVisible());
  const select = page.getByRole("button", { name: "Select report" });
  await select.focus();
  await page.keyboard.press("Enter");
  assert(
    await report.evaluate(
      (pre) => !!pre.textContent && window.getSelection()?.toString() === pre.textContent,
    ),
  );
  const result = fieldsOf(parse((await report.textContent()) ?? ""));
  assert.deepEqual(Object.keys(result).toSorted(), [
    "browser",
    "fixture",
    "fixtureSha256",
    "haclSha256",
    "matched",
    "medians",
    "portableSha256",
    "samples",
    "schema",
  ]);
  assert.equal(result["schema"], "safevote-draft-pairs-v1");
  assert.equal(result["fixture"], "synthetic-draft");
  assert.equal(result["matched"], true);
  const browser = fieldsOf(result["browser"]);
  assert.deepEqual(Object.keys(browser).toSorted(), ["product", "version"]);
  assert(
    ["Chrome", "HeadlessChrome", "Edg", "Safari", "AppleWebKit"].includes(
      String(browser["product"]),
    ),
  );
  assert.match(String(browser["version"]), /^[0-9]{1,5}(?:\.[0-9]{1,5}){0,3}$/);
  assert.match(String(result["fixtureSha256"]), /^[0-9a-f]{64}$/);
  const portable = result["portableSha256"];
  assert.match(String(portable), /^[0-9a-f]{64}$/);
  assert.equal(result["haclSha256"], installed);
  assert.notEqual(portable, installed);
  assert.deepEqual(await page.evaluate(() => Promise.all(window.moduleHashes)), [
    portable,
    portable,
    installed,
    installed,
    installed,
    installed,
    portable,
    portable,
  ]);
  const samples = itemsOf(result["samples"]).map(fieldsOf);
  assert.deepEqual(
    samples.map((s) => s["order"]),
    [
      ["portable", "hacl"],
      ["hacl", "portable"],
    ],
  );
  for (const sample of samples)
    assert.deepEqual(Object.keys(sample).toSorted(), ["hacl", "order", "portable"]);
  const medians = fieldsOf(result["medians"]);
  assert.deepEqual(Object.keys(medians).toSorted(), ["hacl", "portable"]);
  for (const [column, backend] of ["portable", "hacl"].entries()) {
    const stages = ["presentMs", "beginMs", "finishMs", "totalMs"];
    const times = samples.map((s) => fieldsOf(s[backend]));
    const summary = fieldsOf(medians[backend]);
    for (const t of [...times, summary])
      assert.deepEqual(Object.keys(t).toSorted(), stages.toSorted());
    for (const [row, key] of stages.entries()) {
      const median =
        times.reduce((sum, t) => {
          const n = t[key];
          assert(typeof n === "number" && n > 0 && Number.isSafeInteger(n));
          return sum + n;
        }, 0) / 2;
      assert.equal(summary[key], median);
      assert.equal(
        await table.locator("tbody tr").nth(row).locator("td").nth(column).innerText(),
        (median / 1000).toFixed(2) + " s",
      );
    }
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.evaluate(() => document.dispatchEvent(new Event("freeze")));
  assert.equal(await report.textContent(), "");
  assert(await table.isHidden());
  assert.equal(await table.locator("td").count(), 0);
  assert(await select.isHidden());
  assert.equal(await output.getAttribute("data-state"), "ready");
}
