import assert from "node:assert/strict";
import { mkdtempSync, copyFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { launchBrowser, chosenEngine } from "../../tests/browser.ts";
import { checkPage } from "../../tests/accessibility.ts";
const directory = mkdtempSync(join(tmpdir(), "sv-receipt-"));
const file = join(directory, "receipt.html");
copyFileSync("build/web/remote/offline.html", file);
const url = pathToFileURL(file).href;
const example = "examples/sv2/rehearsal/";
const read = (name: string) => readFileSync(example + name, "utf8").trim();
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 800 } });
  const diagnostics: string[] = [];
  page.on("pageerror", (error) => diagnostics.push(error.name));
  page.on("request", (req) => {
    if (req.url() !== url && !req.url().startsWith("blob:")) diagnostics.push("unexpected request");
  });
  page.on("websocket", () => diagnostics.push("unexpected socket"));
  await page.goto(url);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const check = async (status: string) => {
    await button("Check my receipt").click();
    await page.locator('[data-status="' + status + '"]').waitFor({ timeout: 60000 });
    assert(await page.evaluate(() => document.activeElement?.id === "verdict"));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  await checkPage(page, "offline receipt form");
  await check("invalid");
  await page.fill("#pin", read("definition.txt"));
  await page.fill("#code", read("election.txt"));
  await page.setInputFiles("#record", example + "record.svt");
  await page.setInputFiles("#receipt", example + "receipt-1.json");
  await check("excluded");
  await checkPage(page, "recorded but not counted");
  await page.setInputFiles("#receipt", example + "receipt-2.json");
  assert.equal(await page.locator("#verdict").count(), 0);
  const worker = page.waitForEvent("worker");
  await button("Check my receipt").click();
  await worker;
  await button("Cancel check").click();
  await page.locator("output").getByText("Check cancelled.", { exact: false }).waitFor();
  await check("counted");
  await checkPage(page, "counted ballot");
  const change = async (name: string, content: Buffer) =>
    page.setInputFiles("#" + name, {
      name: "sample",
      mimeType: "application/octet-stream",
      buffer: content,
    });
  const ticket = read("receipt-2.json");
  await change(
    "receipt",
    Buffer.from(
      ticket.replace(/"tracker"\s*:\s*"[a-f0-9]{64}"/, '"tracker":"' + "0".repeat(64) + '"'),
    ),
  );
  await check("missing");
  await checkPage(page, "missing tracker");
  await change("receipt", Buffer.from(ticket.replace(/"revision"\s*:\s*2/, '"revision":1')));
  await check("mismatch");
  await change("receipt", Buffer.from("null"));
  await check("invalidReceipt");
  await page.setInputFiles("#receipt", example + "receipt-2.json");
  const bytes = readFileSync(example + "record.svt");
  bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 1, bytes.length - 1);
  await change("record", bytes);
  await check("invalidRecord");
  await page.getByText("row.body-digest", { exact: true }).waitFor();
  await page.fill("#code", "a".repeat(64));
  await check("mismatch");
  await button("Clear all").click();
  for (const field of ["pin", "code", "record", "receipt"])
    assert.equal(await page.inputValue("#" + field), "");
  assert.equal(await page.locator("#verdict").count(), 0);
  assert.deepEqual(diagnostics, []);
  assert(
    await page.evaluate(() => !("SafeVoteBox" in globalThis) && !("SafeVoteCount" in globalThis)),
  );
  console.log(
    chosenEngine(),
    "standalone receipt checks, cancellation, mismatch and altered evidence passed",
  );
} finally {
  await browser.close();
  rmSync(directory, { recursive: true, force: true });
}
