// Exercise the actual portable benchmark page with networking disabled.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";

const fixture = process.argv[2] ?? "sample";
assert(fixture === "sample" || fixture === "interleaved");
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
  await page.goto(pathToFileURL(`build/device/recount-${fixture}.html`).href);
  const run = page.getByRole("button", { name: "Run device test" });
  assert.equal(await page.locator("output").textContent(), "Ready.");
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
  assert.equal(fieldsOf(result["complete"])["nativeMatch"], true);
  for (const phase of ["complete", "cancel", "busy"])
    assert.equal(fieldsOf(result[phase])["terminateCalls"], 1);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(external, 0);
  assert.equal(errors, 0);
  console.log(chosenEngine(), status);
} finally {
  await browser.close();
}
