/* Run with playwright-core and a Chromium-family executable supplied by the host. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
const root = path.resolve(import.meta.dirname, "..");
const previews = path.join(root, "build/previews");

async function walkthrough(page) {
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const title = (name) => page.getByRole("heading", { name, exact: true }).waitFor();
  async function download(button, expectedName) {
    const next = page.waitForEvent("download");
    await click(button);
    const file = await next;
    assert.equal(file.suggestedFilename(), expectedName);
    return file.path();
  }
  const input = page.getByLabel("Import public evidence");
  assert.equal(await page.getByRole("button", { name: "Review selection" }).isEnabled(), false);
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await click("Review selection");
  await title("Review your ballot");
  await page.getByText("Check and discard this preparation", { exact: true }).click();
  await click("Check this preparation");
  await title("Preparation checked and discarded");
  await click("Review selection");
  await title("Review your ballot");
  await click("Cast practice ballot");
  await title("Recorded in the open log");
  const savedReceipt = await download("Save receipt", "safevote-receipt.json");
  await click("Cast a replacement");
  await page.getByRole("radio", { name: "Yes", exact: true }).check();
  await click("Review selection");
  await click("Cast practice ballot");
  await title("Recorded in the open log");
  await click("Result");
  await click("Close and check result");
  await title("Witnessed count");
  assert.deepEqual(await page.locator(".score strong").allTextContents(), ["1", "0"]);
  const closingHistory = await download("Save closing history", "safevote-closing-history.json");
  await click("Receipt");
  await click("Check my current receipt");
  await title("Recorded in the closed log");
  const knownPin = await page.locator("aside code").textContent();
  await page.reload();
  await click("Receipt");
  await input.setInputFiles(savedReceipt);
  await title("Identify the election");
  assert.equal(await page.locator("#expected-pin").inputValue(), "");
  assert.equal(await page.locator("aside code").count(), 0);
  await page.locator("#expected-pin").fill("00".repeat(32));
  await click("Verify this file");
  await title("Verification incomplete");
  await page.locator("#expected-pin").fill(knownPin);
  await click("Verify this file");
  await title("Recorded in the open log");
  const history = JSON.parse(fs.readFileSync(closingHistory, "utf8"));
  history[3][2].reverse();
  const addHistory = page.getByLabel("Add closing history", { exact: true });
  await addHistory.setInputFiles({
    name: "changed-history.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(history)),
  });
  await title("Verification incomplete");
  assert.equal(await page.getByRole("heading", { name: "Recorded in the closed log" }).count(), 0);
  await addHistory.setInputFiles(closingHistory);
  await title("Recorded in the closed log");
  const upgraded = JSON.parse(
    fs.readFileSync(await download("Save receipt", "safevote-receipt.json"), "utf8"),
  );
  assert.deepEqual(upgraded[3][0], JSON.parse(fs.readFileSync(savedReceipt, "utf8"))[3][0]);
  assert.equal(upgraded[3][0][0], "0");
  assert.equal(upgraded[3][1][0], "close");
  await input.setInputFiles(path.join(root, "examples/remote-v1/remote-receipt.json"));
  await title("Recorded in the closed log");
  const req = JSON.parse(
    fs.readFileSync(path.join(root, "examples/remote-v1/remote-receipt.json"), "utf8"),
  );
  req[3][0][2] = "00".repeat(256);
  await input.setInputFiles({
    name: "changed.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(req)),
  });
  await title("Verification incomplete");
  assert.equal(await page.getByRole("heading", { name: "Recorded in the closed log" }).count(), 0);
}
async function main() {
  fs.mkdirSync(previews, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_BIN,
    headless: true,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    const errors = [],
      external = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) external.push(r.url());
    });
    await page.goto(pathToFileURL(path.join(root, "build/web/ui/web/index.html")).href);
    await page.getByRole("heading", { name: "Your ballot" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(previews, "web-ballot.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await walkthrough(page);
    await page.getByRole("button", { name: "Result", exact: true }).click();
    await page.getByRole("button", { name: "Check example result", exact: true }).click();
    await page.getByRole("heading", { name: "Witnessed count" }).waitFor();
    await page.screenshot({ path: path.join(previews, "mobile-result.png") });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log(
      "Desktop and phone layouts, challenge, revote, close, receipt export/import and tamper states passed offline.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
