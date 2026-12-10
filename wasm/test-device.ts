// Exercise the actual portable benchmark page with networking disabled.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";

const fixture = process.argv[2] ?? "sample";
assert(fixture === "sample" || fixture === "interleaved" || fixture === "seal");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  await page.context().setOffline(true);
  let external = 0;
  page.on("request", (request) => {
    if (!/^(file|blob):/.test(request.url())) external++;
  });
  let errors = 0;
  page.on("pageerror", () => errors++);
  let workers = 0;
  page.on("worker", () => workers++);
  const file = fixture === "seal" ? "seal" : "recount-" + fixture;
  await page.goto(pathToFileURL("build/device/" + file + ".html").href);
  const run = page.getByRole("button", { name: "Run device test" });
  assert.equal(await page.locator("output").textContent(), "Ready.");
  const original = await page.evaluateHandle(() => Reflect.get(crypto, "getRandomValues"));
  await run.click();
  assert(await run.isDisabled());
  await page.waitForFunction(
    () => {
      const text = document.querySelector("output")?.textContent ?? "";
      return text.startsWith("Matched") || text.startsWith("Incomplete");
    },
    undefined,
    { timeout: 120000 },
  );
  const status = await page.locator("output").innerText();
  assert.match(status, /^Matched native Lean/);
  const result = fieldsOf(parse(await page.locator("pre").innerText()));
  assert.equal(result["fixture"], fixture);
  assert.equal(
    result["wasmSha256"],
    createHash("sha256").update(readFileSync("build/wasm/safevote.wasm")).digest("hex"),
  );
  if (fixture === "seal") {
    assert.equal(workers, 2);
    assert.equal(result["nativeMatch"], true);
    assert(Number(result["sealMs"]) > 0 && Number(result["checkMs"]) > 0);
    assert.deepEqual(Object.keys(result).toSorted(), [
      "checkMs",
      "choices",
      "columns",
      "contests",
      "fixture",
      "nativeMatch",
      "sealMs",
      "totalMs",
      "wasmSha256",
    ]);
  } else {
    assert.equal(fieldsOf(result["complete"])["nativeMatch"], true);
    for (const phase of ["complete", "cancel", "busy"])
      assert.equal(fieldsOf(result[phase])["terminateCalls"], 1);
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await page.evaluate((saved) => crypto.getRandomValues === saved, original));
  // A blocked worker must never produce a timing or leave synthetic randomness
  // installed after the failed preparation.
  await page.reload();
  const savedRandom = await page.evaluateHandle(() => {
    globalThis.Worker = new Proxy(Worker, {
      construct() {
        throw Error("worker-disabled");
      },
    });
    return Reflect.get(crypto, "getRandomValues");
  });
  await run.click();
  await page.getByText(/^Incomplete test/).waitFor({ timeout: 10000 });
  assert.equal(await page.locator("pre").textContent(), "");
  assert(await page.evaluate((saved) => crypto.getRandomValues === saved, savedRandom));
  assert.equal(external, 0);
  assert.equal(errors, 0);
  console.log(chosenEngine(), status);
} finally {
  await browser.close();
}
