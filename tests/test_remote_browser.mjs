// Optional real browser exercise. Point PLAYWRIGHT_CORE at the installed module entry point.
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || "playwright-core");
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { setup, witness, seal, decrypt, tally, publish } = await import(
  process.cwd() + "/remote/operations.mjs"
);
const { serve } = await import(process.cwd() + "/remote/server.mjs");
const tmp = mkdtempSync(join(tmpdir(), "sv-web-"));
const root = tmp + "/test";
let context, srv, browser;
try {
  const { pin, stop } = await setup(root, { start: Math.floor(Date.now() / 1000) - 1, seconds: 600 });
  let now = stop - 5;
  srv = await serve(root + "/intake", { port: 0, clock: () => now });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM, headless: true });
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.setDefaultTimeout(10000);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const heading = (name) => page.getByRole("heading", { name, exact: true }).waitFor();
  const open = async () => {
    await page.goto(srv.origin);
    await page.fill("#pin", pin);
    await page.setInputFiles("#key", root + "/voters/1.json");
    await page.fill("#pass", readFileSync(root + "/voters/1.pass", "utf8").trim());
    await click("Open ballot");
  };
  await page.goto(srv.origin);

  await open();
  await heading("Cedar County rehearsal");
  await page.getByLabel("River Chen").check();
  await page.getByLabel("Yes").check();
  await click("Review ballot");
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
  await open();
  await heading("Confirm your return");
  await click("Retry return");
  await heading("Return accepted");
  const [download] = await Promise.all([page.waitForEvent("download"), click("Save receipt")]);
  await download.saveAs(tmp + "/ticket.json");
  await open();
  await page.getByLabel("Alex Taylor").check();
  await page.getByLabel("No", { exact: true }).check();
  await click("Review ballot");
  await click("Cast replacement");
  await heading("Return accepted");
  now = stop;
  srv.box.freeze(tmp + "/board");
  const sigs = await Promise.all(
    [1, 2, 4].map((i) => witness(root + "/witnesses/" + i + ".json", tmp + "/board", () => now)),
  );
  seal(pin, tmp + "/board", tmp + "/sealed", sigs);
  const shares = await Promise.all(
    [1, 3].map((i) => decrypt(root + "/guardians/" + i + ".json", tmp + "/sealed", () => now)),
  );
  await tally(pin, tmp + "/sealed", tmp + "/result", shares);
  publish(root + "/intake", tmp + "/result");
  await page.locator(".actions button").filter({ hasText: "Verify a result" }).click();
  await click("Check result");
  await heading("Your ballot counted");

  await page.goto(pathToFileURL(process.cwd() + "/remote/index.html").href);
  await page.fill("#pin", pin);
  await page.setInputFiles("#receipt", tmp + "/ticket.json");
  await page.setInputFiles("#record", tmp + "/result");
  await click("Check result");
  await heading("A later ballot replaced this return");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(failures, []);
  console.log(
    "Mobile layout, offline challenge, lost response, retry after reload, replacement, result, offline receipt passed",
  );
} finally {
  await browser?.close();
  srv?.server.close();
  rmSync(tmp, { recursive: true, force: true });
}
