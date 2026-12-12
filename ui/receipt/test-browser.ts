import { amendedTallyFixture, amendedTicket } from "../../tests/amended-tally-fixture.ts";
import assert from "node:assert/strict";
import { mkdtempSync, copyFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { openReceiptCases } from "../../tests/open-receipt-fixture.ts";
import { fieldsOf, parse, textOf } from "../../tests/helpers.ts";
import { witnessedPlatformFinal } from "../../tests/test_witnessed_platform.ts";
import { launchBrowser, chosenEngine } from "../../tests/browser.ts";
import { receiptCatalogues } from "../i18n/receipt.ts";
import { checkPage } from "../../tests/accessibility.ts";
const directory = mkdtempSync(join(tmpdir(), "sv-receipt-"));
const file = join(directory, "receipt.html");
copyFileSync("build/web/remote/offline.html", file);
const url = pathToFileURL(file).href;
const example = "examples/sv2/rehearsal/";
const read = (name: string) => readFileSync(example + name, "utf8").trim();
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 600 } });
  const diagnostics: string[] = [];
  page.on("pageerror", (error) => diagnostics.push(error.name));
  page.on("request", (req) => {
    if (req.url() !== url && !req.url().startsWith("blob:")) diagnostics.push("unexpected request");
  });
  page.on("websocket", () => diagnostics.push("unexpected socket"));
  let workers = 0;
  let choosers = 0;
  page.on("worker", () => {
    workers++;
  });
  // Keep chooser interception active before any keyboard activation.
  page.on("filechooser", () => {
    choosers++;
  });
  await page.goto(url);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const tab = chosenEngine() === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  async function focused(id: string) {
    // WebKit can finish scrolling a newly focused control on a later frame.
    // Observe the browser's own focus and scroll, without moving either.
    await page.waitForFunction(
      (expected) => {
        const element = document.activeElement;
        if (element?.id !== expected) return false;
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return (
          left >= 0 &&
          right <= innerWidth &&
          Math.ceil(top) >= 0 &&
          Math.floor(bottom) <= innerHeight
        );
      },
      id,
      { timeout: 3000 },
    );
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id);
  }
  async function tabTo(id: string) {
    await page.keyboard.press(tab);
    await focused(id);
  }
  async function verdict(status: string) {
    await page.locator('[data-status="' + status + '"]').waitFor({ timeout: 60000 });
    await focused("verdict");
  }
  async function check(status: string) {
    await page.locator("#check").click();
    await verdict(status);
  }
  async function choose(key: "receipt" | "record", name: string) {
    const before = choosers;
    const [picker] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.keyboard.press("Enter"),
    ]);
    assert.equal(choosers, before + 1);
    assert.equal(await picker.element().getAttribute("id"), key);
    assert.equal(picker.isMultiple(), false);
    assert.equal(await page.locator("#verdict").count(), 0);
    assert.equal(await page.inputValue("#" + key), "");
    await picker.setFiles(example + name);
    await focused(key);
  }
  const { en, es } = receiptCatalogues;
  async function translated(locale: keyof typeof receiptCatalogues) {
    const catalogue = receiptCatalogues[locale];
    assert.equal(await page.locator("html").getAttribute("lang"), locale);
    assert.equal(await page.locator("html").getAttribute("dir"), "ltr");
    assert.equal(await page.title(), catalogue.pageTitle);
    assert.equal(await page.locator("h1").innerText(), catalogue.title);
    assert.equal(await button(catalogue.languageName).getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('[aria-pressed="true"]').count(), 1);
  }
  await translated("en");
  await checkPage(page, "offline receipt form");
  await tabTo("language-en");
  await tabTo("language-es");
  await page.keyboard.press("Enter");
  await translated("es");
  await button(es.check).press("Enter");
  await verdict("invalid");
  assert.equal(await page.locator("#outcome-message").innerText(), es["body.invalid"]);
  await button(en.languageName).press("Enter");
  await translated("en");
  await check("invalid");
  await check("invalid");
  await tabTo("next");
  await page.keyboard.press("Enter");
  await focused("pin");
  const pin = read("definition.txt");
  const code = read("election.txt");
  await page.keyboard.insertText(pin);
  await tabTo("code");
  await page.keyboard.insertText(code.slice(0, -1));
  await page.keyboard.press("Enter");
  await verdict("invalid");
  await tabTo("next");
  await page.keyboard.press("Enter");
  await focused("code");
  await page.keyboard.insertText(code);
  await tabTo("record");
  await choose("record", "record.svt");
  const record = await page.inputValue("#record");
  await tabTo("receipt");
  await choose("receipt", "receipt-1.json");
  await tabTo("check");
  await page.keyboard.press("Enter");
  await verdict("excluded");
  assert.equal(workers, 1);
  const firstTracker = await page.locator(".receipt-result code").first().innerText();
  assert(read("receipt-1.json").includes(firstTracker));
  await checkPage(page, "recorded but not counted");

  // Start at the first verdict. The action clears the old receipt and
  // result before the chooser opens, and keeps the original public inputs.
  await tabTo("next");
  assert(await button("Check another receipt").isVisible());
  await choose("receipt", "receipt-2.json");
  assert.equal(await page.inputValue("#record"), record);
  assert.equal(await page.inputValue("#pin"), pin);
  assert.equal(await page.inputValue("#code"), code);
  assert.equal(await page.getByText(firstTracker, { exact: true }).count(), 0);
  await tabTo("check");
  const worker = page.waitForEvent("worker");
  await page.keyboard.press("Enter");
  await worker;
  await focused("cancel");
  await page.keyboard.press("Enter");
  await page.locator("output").getByText("Check cancelled.", { exact: false }).waitFor();
  await focused("check");
  await page.keyboard.press("Enter");
  await verdict("counted");
  assert.equal(workers, 3);
  assert.equal(choosers, 3);
  assert.equal(await page.inputValue("#record"), record);
  const secondTracker = await page.locator(".receipt-result code").first().innerText();
  assert(read("receipt-2.json").includes(secondTracker));
  assert.notEqual(firstTracker, secondTracker);
  await checkPage(page, "counted ballot");

  // Language changes neither clear the form nor trigger a new verification.
  await button(es.languageName).press("Enter");
  await translated("es");
  assert.equal(await page.locator("#verdict").innerText(), es.counted);
  assert.equal(await page.locator(".receipt-result code").first().innerText(), secondTracker);
  assert.equal(await page.inputValue("#record"), record);
  assert.equal(workers, 3);
  await button(es.check).press("Enter");
  await verdict("counted");
  assert.equal(workers, 4);
  assert.equal(choosers, 3);
  assert.equal(await page.locator(".receipt-result strong").innerText(), "2");
  assert.equal(await page.locator("#outcome-message").innerText(), es["body.counted"]);
  await checkPage(page, "Spanish counted ballot");
  await tabTo("next");
  assert(await button(es.another).isVisible());
  await button(en.languageName).press("Enter");
  await translated("en");
  assert.equal(await page.locator("#verdict").innerText(), en.counted);
  assert.equal(await page.locator(".receipt-result code").first().innerText(), secondTracker);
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
  assert.equal(await page.locator("#receipt").getAttribute("aria-invalid"), "true");
  await checkPage(page, "invalid receipt");
  await tabTo("next");
  await choose("receipt", "receipt-2.json");
  const bytes = readFileSync(example + "record.svt");
  bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 1, bytes.length - 1);
  await change("record", bytes);
  await check("invalidRecord");
  await page.getByText("row.body-digest", { exact: true }).waitFor();
  await checkPage(page, "unverified final record");
  const currentReceipt = await page.inputValue("#receipt");
  await tabTo("next");
  await choose("record", "record.svt");
  assert.equal(await page.inputValue("#receipt"), currentReceipt);
  await page.fill("#code", "a".repeat(64));
  await check("mismatch");
  await tabTo("next");
  await tabTo("clear");
  await page.keyboard.press("Enter");
  await focused("pin");
  assert.equal(await page.getByText(secondTracker, { exact: true }).count(), 0);
  for (const field of ["pin", "code", "record", "receipt"])
    assert.equal(await page.inputValue("#" + field), "");
  assert.equal(await page.locator("#verdict").count(), 0);
  // Same file controls as the organizer's ordinary handout. No network or new pins.
  const amended = amendedTallyFixture();
  await page.fill("#pin", amended.pin);
  await page.fill("#code", amended.election);
  await change("record", amended.valid);
  await change("receipt", Buffer.from(JSON.stringify(amendedTicket(amended, 12))));
  await check("selected");
  assert.equal(await page.locator("#verdict").innerText(), en.selected);
  await page.getByText("city", { exact: true }).waitFor();
  await checkPage(page, "amended ballot with a surviving contest");
  await button(es.languageName).press("Enter");
  assert.equal(await page.locator("#verdict").innerText(), es.selected);
  await change("receipt", Buffer.from(JSON.stringify(amendedTicket(amended, 9))));
  await check("selected-empty");
  assert.equal(await page.locator("#outcome-message").innerText(), es["body.selected-empty"]);
  await checkPage(page, "amended ballot with no surviving parts in Spanish");
  await change("record", amended.wrongTotal);
  await check("invalidRecord");
  await page.getByText("tally.combine", { exact: true }).waitFor();
  assert.equal(await page.getByText("city", { exact: true }).count(), 0);
  // The mixed election replaced the original credential with a Chromium
  // passkey. The retained signed final record counts its revision-1 ballot.
  const platform = witnessedPlatformFinal();
  const saved = {
    pin: platform.pin.toString("hex"),
    code: platform.code.toString("hex"),
    tracker: platform.tracker.toString("hex"),
    revision: 1,
  };
  const finalRoot = "5fbe0dfe96cd6960785645160081053d16f57ce0958a857deaaad292213680b8";
  const displayCodes = () => page.locator(".receipt-result code").allTextContents();
  const mixedReceipt = (fields: Partial<typeof saved>) =>
    change("receipt", Buffer.from(JSON.stringify({ ...saved, ...fields })));
  await page.fill("#pin", saved.pin);
  await page.fill("#code", saved.code);
  await change("record", platform.record);
  await mixedReceipt({});
  await check("counted");
  assert.deepEqual(await displayCodes(), [saved.tracker, finalRoot]);
  assert.equal(await page.locator(".receipt-result strong").innerText(), "1");

  const missing = "00".repeat(32);
  assert.notEqual(saved.tracker, missing);
  await mixedReceipt({ tracker: missing });
  await check("missing");
  assert.deepEqual(await displayCodes(), [missing, finalRoot]);

  await mixedReceipt({ revision: 2 });
  await check("mismatch");
  assert.deepEqual(await displayCodes(), [finalRoot]);

  const wrongPin = (saved.pin[0] === "0" ? "1" : "0") + saved.pin.slice(1);
  await page.fill("#pin", wrongPin);
  await mixedReceipt({});
  await check("mismatch");
  assert.deepEqual(await displayCodes(), []);
  // Give the receipt the same substituted pin: only checking the record
  // against the independently entered pin can detect the substitution now.
  await mixedReceipt({ pin: wrongPin });
  await check("invalidRecord");
  assert.deepEqual(await displayCodes(), ["row.body-digest"]);

  const openCases = openReceiptCases();
  async function checkOpen(id: string, receiptFile?: string) {
    const entry = openCases.find((sample) => sample.id === id);
    assert(entry, id);
    const { pin: definition, code: election, tracker, revision } = entry;
    const receipt = { pin: definition, code: election, tracker, revision };
    const receiptBytes =
      receiptFile === undefined ? Buffer.from(JSON.stringify(receipt)) : readFileSync(receiptFile);
    assert.deepEqual(parse(receiptBytes.toString()), receipt);
    await page.fill("#pin", definition);
    await page.fill("#code", election);
    await change("receipt", receiptBytes);
    await change("record", entry.record);
    if (entry.reply.startsWith("refuse ")) {
      await check("invalidRecord");
      assert.deepEqual(await displayCodes(), [entry.reply.slice(7)]);
      return;
    }
    const response = fieldsOf(parse(entry.reply));
    const status = textOf(response["status"]);
    const root = textOf(response["root"]);
    await check(status);
    assert.deepEqual(await displayCodes(), status === "mismatch" ? [root] : [tracker, root]);
  }
  await checkOpen("exchange-excluded", "examples/sv2/exchange/open-receipt-1.json");
  await checkOpen("exchange-counted", "examples/sv2/exchange/open-receipt-2.json");
  await checkOpen("exchange-mismatch");
  await checkOpen("exchange-missing");
  await checkOpen("write-in-damaged-count");
  // Recover in place by changing only the file. Both pins and the saved receipt stay selected.
  const recovered = openCases.find((entry) => entry.id === "write-in-counted");
  assert(recovered);
  await change("record", recovered.record);
  await check("counted");
  assert.deepEqual(await displayCodes(), [
    recovered.tracker,
    fieldsOf(parse(recovered.reply))["root"],
  ]);

  assert.deepEqual(diagnostics, []);
  assert(
    await page.evaluate(() => !("SafeVoteBox" in globalThis) && !("SafeVoteCount" in globalThis)),
  );
  console.log(
    chosenEngine(),
    "offline keyboard receipt replacement, fresh verification, cancellation and error recovery passed",
  );
} finally {
  await browser.close();
  rmSync(directory, { recursive: true, force: true });
}
