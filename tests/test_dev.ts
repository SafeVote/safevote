// Exercise the same local-only starter a contributor gets from make dev.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDev } from "../scripts/dev/server.ts";
import { auditRecord } from "../remote/evidence.ts";
import { audit } from "../remote/shared.ts";
import { checkPage } from "./accessibility.ts";
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || "playwright-core");

const app = await startDev();
const files = mkdtempSync(join(tmpdir(), "sv-dev-downloads-"));
const secret = new URLSearchParams(new URL(app.url).hash.slice(1)).get("session")!;
const post = (path: string, data: unknown, token = secret, origin = app.origin) =>
  fetch(app.origin + "/api/" + path, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, origin },
    body: JSON.stringify(data),
  });
const shot = async (name: string) => {
  if (process.env.SV_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.SV_SCREENSHOTS, "dev-" + name + ".png"),
      fullPage: true,
    });
};
let browser, page;
try {
  assert.match(app.url, /^http:\/\/127\.0\.0\.1:\d+\/#session=[A-Za-z0-9_-]{43}$/);
  const landing = await fetch(app.origin);
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
  assert(!(await landing.text()).includes(secret));
  for (const path of [
    "/scripts/dev/server.ts",
    "/api/start",
    "/intake/key.json",
    "/public/result.ndjson",
    "/ui/web/verifier.js?other",
    "/dev/../../package.json",
  ]) {
    assert.equal((await fetch(app.origin + path)).status, 404);
  }
  const hostCheck = await new Promise<number>((resolve, reject) => {
    const req = request(app.origin, { headers: { host: "forged.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode!);
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(hostCheck, 403);
  assert.equal((await post("start", "x", "A".repeat(43))).status, 403);
  assert.equal((await post("start", "x", secret, "https://attacker.invalid")).status, 403);
  assert.equal((await post("start", ["sv-key-1", "x", "private"])).status, 400);
  assert.equal((await post("start", "too long".repeat(9000))).status, 413);
  assert.equal((await post("finish", "x")).status, 409);
  assert.deepEqual(readdirSync(app.directory), []);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM, headless: true });
  const context = await browser.newContext({
    viewport: { width: 1190, height: 850 },
    acceptDownloads: true,
  });
  page = await context.newPage();
  const errors: string[] = [],
    sent: { path: string; data: unknown }[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.protocol === "blob:") return;
    if (url.origin !== app.origin || url.search || url.hash || req.url().includes(secret))
      errors.push("unexpected-url");
    if (req.method() !== "POST") return;
    const body = req.postData();
    if (!body || /sv-key-1|PRIVATE KEY|Leave blank|Yes|No|openings|passphrase/.test(body))
      errors.push("private-data");
    sent.push({ path: url.pathname, data: JSON.parse(body) });
  });
  page.setDefaultTimeout(20000);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const heading = (name: string) => page.getByRole("heading", { name, exact: true }).waitFor();
  const save = async (name: string, filename: string) => {
    const [file] = await Promise.all([page.waitForEvent("download"), button(name).click()]);
    await file.saveAs(join(files, filename));
  };
  await page.goto(app.origin);
  await heading("Open the private link");
  await page.goto(app.url);
  await heading("One voter, two receipts");
  assert.equal(page.url(), app.origin + "/");
  await checkPage(page, "developer start");
  await shot("start");
  await button("Start rehearsal").click();
  await heading("Should the library open on Sundays?");
  await checkPage(page, "developer ballot");
  assert.equal(sent[0].path, "/api/start");
  assert.match(sent[0].data as string, /^[89a-f][0-9a-f]{510}[13579bdf]$/);
  const electionDir = join(app.directory, readdirSync(app.directory)[0]);
  assert.deepEqual(readdirSync(join(electionDir, "voters")), []);
  assert(await button("Cast ballot").isDisabled());
  await page.getByLabel("Yes", { exact: true }).check();
  // A lost acknowledgement must resend the identical encrypted return.
  await page.route(
    "**/api/cast",
    async (route) => {
      const accepted = await route.fetch();
      assert.equal(accepted.status(), 200);
      await route.abort();
    },
    { times: 1 },
  );
  await button("Cast ballot").click();
  await button("Retry same ballot").click();
  await button("Cast replacement").waitFor();
  assert.deepEqual(sent[1], sent[2]);
  assert(await button("Cast replacement").isDisabled());
  await page.setViewportSize({ width: 320, height: 740 });
  await checkPage(page, "developer replacement");
  await shot("mobile");
  await page.getByLabel("No", { exact: true }).check();
  await button("Cast replacement").click();
  await heading("Both ballots were received.");
  await checkPage(page, "developer close");
  await page.setViewportSize({ width: 1190, height: 850 });
  // A page that merely renders a server assertion would accept this response.
  await page.route(
    "**/api/finish",
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.proofs[1].turnout = 2;
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await button("Close and verify").click();
  await page.getByText(/This step could not be verified/).waitFor();
  assert.equal(await page.getByText("Original record verified", { exact: true }).count(), 0);
  await button("Close and verify").click();
  await heading("Only your replacement counted.");
  await heading("Changed total rejected");
  await page.getByText("Superseded", { exact: true }).waitFor();
  await page.getByText("Counted", { exact: true }).waitFor();
  await checkPage(page, "developer evidence");
  await shot("result");
  assert.deepEqual(
    sent.map(({ path }) => path),
    ["/api/start", "/api/cast", "/api/cast", "/api/cast", "/api/finish", "/api/finish"],
  );
  assert.match(sent.at(-1)!.data as string, /^[a-f0-9]{64}$/);
  const pin = sent.at(-1)!.data as string;
  for (const [i, request] of [sent[1], sent[3]].entries()) {
    const [body, signature] = request.data as [unknown[], string];
    assert.equal(body[0], sent[0].data);
    assert.equal(body[1], String(i + 1));
    assert.match(signature, /^[a-f0-9]{512}$/);
  }
  await save("Save receipt 1", "first.json");
  await save("Save receipt 2", "second.json");
  await save("Download original record", "original.ndjson");
  await save("Download changed copy", "changed.ndjson");
  const original = join(files, "original.ndjson");
  for (const [name, expected] of [
    ["first", "superseded"],
    ["second", "counted"],
  ]) {
    const receipt = JSON.parse(readFileSync(join(files, name + ".json"), "utf8"));
    const { result } = await auditRecord(pin, original, receipt);
    assert.deepEqual(result.totals, [0, 1, 0]);
    assert.equal(result.receipt, expected);
  }
  assert.throws(() => audit("recount", pin, join(files, "changed.ndjson")), /wrong-total/);
  assert.equal((await post("cast", sent[3].data)).status, 409);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  await button("Start another rehearsal").click();
  await heading("Should the library open on Sundays?");
  assert(!existsSync(electionDir));
  assert.equal(readdirSync(app.directory).length, 1);
  assert.notEqual(sent.at(-1)!.data, sent[0].data);
  assert.equal(await page.getByText("Superseded", { exact: true }).count(), 0);
  assert.equal((await post("cast", sent[3].data)).status, 400);
  assert.deepEqual(errors, []);
  console.log(
    "Developer rehearsal, encrypted retry, replacement, two recounts and changed-total rejection passed.",
  );
} catch (error) {
  if (page) {
    console.error((await page.locator("body").innerText()).slice(0, 900));
    await shot("failure");
  }
  throw error;
} finally {
  await browser?.close();
  await app.close();
  await app.close();
  rmSync(files, { recursive: true, force: true });
  assert(!existsSync(app.directory));
}
