// Optional real browser exercise. Point PLAYWRIGHT_CORE at the installed module entry point.
import assert from "node:assert/strict";
import { checkPage } from "./accessibility.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Route } from "playwright-core";
import { setup, witness, seal, decrypt, tally, publish } from "../remote/operations.ts";
import { serve } from "../remote/server.ts";
import type { Served } from "../remote/server.ts";
import { launchChromium } from "./browser.ts";
import { credentialFileOf, localBox, parse, receiptOf, textOf } from "./helpers.ts";
const tmp = mkdtempSync(join(tmpdir(), "sv-web-"));
const root = tmp + "/test";
const pending = (route: Route): Promise<void> =>
  route.fulfill({ status: 202, json: { state: "pending" } });
let srv: Served | undefined, browser: Browser | undefined;
try {
  const { pin, stop } = await setup(root, {
    start: Math.floor(Date.now() / 1000) - 1,
    seconds: 600,
  });
  let now = stop - 5;
  srv = await serve(root + "/intake", { port: 0, clock: () => now });
  const { origin } = srv;
  browser = await launchChromium(process.env["CHROMIUM"]);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const shot = async (name: string): Promise<void> => {
    const folder = process.env["SV_SCREENSHOTS"];
    if (!folder) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(folder, name + ".png"), fullPage: true });
  };
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.setDefaultTimeout(10000);
  const click = (name: string): Promise<void> =>
    page.getByRole("button", { name, exact: true }).click();
  const heading = (name: string): Promise<void> =>
    page.getByRole("heading", { name, exact: true }).waitFor();
  // The name of the form field that holds keyboard focus.
  const focusedField = (): Promise<string | null> =>
    page.evaluate(() => {
      const focused = document.activeElement;
      return focused instanceof HTMLInputElement ? focused.name : null;
    });
  const open = async (method?: "file" | "notice"): Promise<void> => {
    await page.goto("about:blank");
    await page.goto(origin + (method === "notice" ? "/#pin=" + pin : ""));
    if (method !== "notice") {
      if (method === "file")
        await page.setInputFiles("#code-file", root + "/public/fingerprint.txt");
      else await page.fill("#pin", pin);
      await click("Find my election");
    }
    await page.setInputFiles("#key", root + "/voters/1.json");
    await page.fill("#pass", readFileSync(root + "/voters/1.pass", "utf8").trim());
    await click("Open ballot");
  };
  await page.goto(origin);
  await heading("Find your ballot");
  await checkPage(page, "voter home");
  if (process.env["SV_SCREENSHOTS"]) {
    await shot("voter-mobile");
    await page.setViewportSize({ width: 1240, height: 850 });
    await shot("voter");
    await page.setViewportSize({ width: 390, height: 844 });
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.fill("#pin", "0".repeat(64));
  await click("Find my election");
  await page.getByText("The election code does not match.", { exact: false }).waitFor();
  assert.equal(await page.locator("#key").count(), 0);
  // An older phone or an embedded web view: no URL.canParse and no site storage.
  // The organizer link still appears, and a voter who cannot keep a retry copy
  // is told so before anything is sent, not that the key is wrong.
  const older = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await older.addInitScript(() => {
    Reflect.deleteProperty(URL, "canParse");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: null });
  });
  await older.route("**/directory", (route) =>
    route.fulfill({ status: 200, json: { organizerUrl: "https://organizer.example/" } }),
  );
  const olderPage = await older.newPage();
  olderPage.on("pageerror", (e) => failures.push(e.message));
  olderPage.setDefaultTimeout(10000);
  await olderPage.goto(origin + "/#pin=" + pin);
  await olderPage.locator('#organizer[href="https://organizer.example/"]').waitFor();
  await olderPage.setInputFiles("#key", root + "/voters/1.json");
  await olderPage.fill("#pass", readFileSync(root + "/voters/1.pass", "utf8").trim());
  await olderPage.getByRole("button", { name: "Open ballot", exact: true }).click();
  await olderPage
    .getByText("This browser can’t save a return for retry.", { exact: false })
    .waitFor();
  await older.close();
  await open("file");
  await heading("Cedar County rehearsal");
  await checkPage(page, "marking the ballot");
  await click("Review ballot");
  await page.getByText("Choose one option or select Leave blank", { exact: false }).waitFor();
  assert.equal(await focusedField(), "race0");
  await page.getByLabel("River Chen").check();
  await page.getByLabel("Yes").check();
  await shot("ballot");
  await click("Review ballot");
  await shot("review");
  await click("Edit Representative");
  assert.equal(await focusedField(), "race0");
  assert(await page.getByLabel("River Chen").isChecked());
  await click("Review ballot");
  await page.getByText("How can I check the encryption?").click();
  await checkPage(page, "review and challenge");
  await click("Check and discard draft");
  await page.getByText("The draft matched", { exact: false }).waitFor();
  await click("Review ballot");
  await page.route(
    "**/cast",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await click("Cast ballot");
  await page.locator("#error:not(:empty)").waitFor();
  await page.route("**/status", pending, { times: 1 });
  await open("notice");
  await heading("Receipt pending");
  await checkPage(page, "pending delivery");
  assert.equal(await page.getByRole("button", { name: "Save receipt" }).count(), 0);
  await page.route("**/cast", pending, { times: 1 });
  await click("Retry return");
  await page.getByText("Your saved ballot is still here.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Save receipt" }).count(), 0);
  await open();
  await heading("Confirm your return");
  // A bogus receipt must not clear the exact retry or claim success.
  const saved = (): Promise<[string, unknown][]> =>
    page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("sv.pending.")));
  const pendingBefore = await saved();
  assert.equal(pendingBefore.length, 1);
  await page.route(
    "**/cast",
    async (route) => {
      const reply = await route.fetch();
      const ticket = receiptOf(await reply.json());
      ticket[4] = "00".repeat(256);
      await route.fulfill({ status: 200, json: ticket });
    },
    { times: 1 },
  );
  await click("Retry return");
  await page.locator("#error:not(:empty)").waitFor();
  assert.deepEqual(await saved(), pendingBefore);
  assert.equal(await page.getByRole("heading", { name: "Ballot received" }).count(), 0);
  await click("Retry return");
  await heading("Ballot received");
  await checkPage(page, "signed receipt");
  assert.deepEqual(await saved(), []);
  await shot("receipt");
  const [download] = await Promise.all([page.waitForEvent("download"), click("Save receipt")]);
  assert.equal(download.suggestedFilename(), "safevote-receipt.json");
  await download.saveAs(tmp + "/ticket.json");
  await page.route("**/status", pending, { times: 1 });
  await open();
  await heading("Receipt pending");
  await click("Check again");
  await heading("Ballot received");
  await open();
  await page.getByLabel("Alex Taylor").check();
  await page.getByLabel("No", { exact: true }).check();
  await click("Review ballot");
  await click("Cast replacement");
  await heading("Ballot received");
  now = stop;
  localBox(srv).freeze(tmp + "/board");
  const sigs = await Promise.all(
    [1, 2, 4].map((i) => witness(root + "/witnesses/" + i + ".json", tmp + "/board", () => now)),
  );
  seal(pin, tmp + "/board", tmp + "/sealed", sigs);
  const shares = await Promise.all(
    [1, 3].map((i) => decrypt(root + "/guardians/" + i + ".json", tmp + "/sealed", () => now)),
  );
  await tally(pin, tmp + "/sealed", tmp + "/result", shares);
  publish(root + "/intake", tmp + "/result");
  await page.locator(".actions button").filter({ hasText: "Check after the count" }).click();
  await click("Check result");
  await heading("Your ballot counted");
  await checkPage(page, "successful recount");
  await shot("counted");
  await click("Check another receipt");
  await click("Check result");
  await heading("The totals checked out");

  const external: string[] = [];
  page.on("request", (req) => {
    if (/^https?:/.test(req.url())) external.push(req.url());
  });
  await page.goto(pathToFileURL(process.cwd() + "/build/web/remote/index.html").href);
  await page.fill("#pin", pin);
  await page.setInputFiles("#receipt", tmp + "/ticket.json");
  await page.setInputFiles("#record", tmp + "/result");
  await click("Check result");
  await heading("A later ballot replaced this one");
  await checkPage(page, "superseded receipt");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click("Set up a key");
  await page.fill("#newpass", "a synthetic phrase");
  await page.fill("#repeat", "a different phrase");
  await click("Create key");
  await page.getByText("The passphrases differ.", { exact: false }).waitFor();
  await page.fill("#repeat", "a synthetic phrase");
  await click("Create key");
  await heading("Save both files");
  const downloadJSON = async (label: string): Promise<unknown> => {
    const [artifact] = await Promise.all([page.waitForEvent("download"), click(label)]);
    return parse(readFileSync(await artifact.path(), "utf8"));
  };
  const backup = credentialFileOf(await downloadJSON("Save encrypted key"));
  const share = textOf(await downloadJSON("Save public key"));
  assert.equal(backup[0], "sv-key-1");
  assert.equal(backup[1], share);
  assert.match(share, /^[0-9a-f]{512}$/);
  assert.deepEqual(failures, []);
  assert.deepEqual(external, [], "offline verifier must never fetch a network resource");
  console.log(
    "Voter flow passed including code checks, archive delay, retry, replacement, recount, offline receipt and key backup.",
  );
} finally {
  await browser?.close();
  srv?.server.close();
  rmSync(tmp, { recursive: true, force: true });
}
