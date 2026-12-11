// Copy only the standalone HTML. The signed fixtures are supplied through
// the file picker, with both pins entered independently of the evidence.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPage } from "../../tests/accessibility.ts";
import { chosenEngine, launchBrowser } from "../../tests/browser.ts";
import { openingFixture } from "../../tests/opening-fixture.ts";

const fixture = openingFixture();
const pin = fixture.pin.toString("hex");
const code = fixture.code.toString("hex");
const browser = await launchBrowser(process.env["CHROMIUM"]);
const directory = mkdtempSync(join(tmpdir(), "sv-opening-"));
try {
  const file = join(directory, "opening.html");
  copyFileSync("build/wasm/opening.html", file);
  const url = pathToFileURL(file).href;
  const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 800 } });
  const unexpected: string[] = [];
  page.context().on("request", (request) => {
    if (request.url() !== url && !request.url().startsWith("blob:"))
      unexpected.push("unexpected request");
  });
  page.on("websocket", () => unexpected.push("unexpected socket"));
  page.on("pageerror", (error) => unexpected.push(error.message));
  await page.goto(url);

  const field = (id: string) => page.getByTestId(id);
  const result = page.locator("section[data-status]");
  async function fits() {
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "opening check overflows at 320px",
    );
  }
  async function cleared() {
    assert.equal(await result.count(), 0);
    assert.equal(await field("root").count(), 0);
  }
  async function upload(buffer: Buffer) {
    await field("record").setInputFiles({
      name: "opening.svo",
      mimeType: "application/octet-stream",
      buffer,
    });
    await cleared();
  }
  async function check(status: string, reason?: string) {
    await cleared();
    await field("check").click();
    await result.waitFor({ timeout: 90000 });
    assert.equal(await result.getAttribute("data-status"), status, await result.innerText());
    assert.equal(await page.evaluate(() => document.activeElement?.id), "verdict");
    if (reason) assert.equal(await field("reason").innerText(), reason);
    if (status !== "verified") assert.equal(await field("quorum").count(), 0);
    await fits();
  }
  async function verified(root: string, size: number, guardians: string, quorum: boolean) {
    await check("verified");
    assert.equal(await field("root").innerText(), root);
    assert.equal(await field("size").innerText(), String(size));
    assert.equal(await field("guardians").innerText(), guardians);
    assert.equal(await field("threshold").innerText(), "2");
    assert.equal(await field("quorum").innerText(), quorum ? "Met" : "Not met");
    assert.equal(await field("quorum").getAttribute("data-quorum"), String(quorum));
  }

  await fits();
  await checkPage(page, "offline opening form");
  assert.equal(await field("mode").inputValue(), "");
  await check("invalidMode");
  // A repeated submission should return focus to the unchanged error.
  await field("check").click();
  assert.equal(await result.getAttribute("data-status"), "invalidMode");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "verdict");
  await field("mode").selectOption("test");
  await field("pin").fill(pin);
  await field("code").fill(code);
  await check("invalidRecord");
  await upload(fixture.missing);
  await check("refused", "row.missing");
  await checkPage(page, "missing signed opening body");

  // A valid prefix can contain no reports at all or too few ready guardians.
  const reports = field("zero-reports");
  await upload(fixture.empty);
  await verified(fixture.emptyRoot, 7, "None", false);
  assert.equal(
    await reports.locator("p").innerText(),
    "No verified zero reports in this snapshot.",
  );
  await upload(fixture.partial);
  await verified(fixture.partialRoot, 8, "1", false);
  assert.equal(
    await reports.locator("p").innerText(),
    "No verified zero reports in this snapshot.",
  );
  await checkPage(page, "partial guardian readiness");

  await upload(fixture.full);
  await verified(fixture.fullRoot, 10, "1, 2", true);
  const report = reports.getByRole("listitem");
  assert.equal(await report.count(), 1);
  assert.equal(await report.getAttribute("data-position"), "8");
  assert.equal(await report.getAttribute("data-size"), "8");
  assert.match(await report.innerText(), /first 8 entries contain no ballots/);
  await checkPage(page, "opening quorum and signed zero report");

  // An edit must invalidate the prior verdict before another check starts.
  await field("pin").fill(code);
  await check("refused", "row.body-digest");
  await field("pin").fill(pin);
  await field("code").fill(pin);
  await check("refused", "lock.code");
  await field("code").fill(code);
  await field("mode").selectOption("live");
  await check("refused", "definition.invalid");
  await field("reset").click();
  for (const id of ["mode", "pin", "code", "record"])
    assert.equal(await field(id).inputValue(), "");
  await cleared();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "mode");
  assert.deepEqual(unexpected, []);
  console.log(
    chosenEngine(),
    "offline opening evidence, quorum, independent pins and reset passed",
  );
} finally {
  await browser.close();
  rmSync(directory, { recursive: true, force: true });
}
