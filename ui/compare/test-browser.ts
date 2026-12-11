// Open the shipped file offline. All inputs are public synthetic signed records.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { readCheckpoint, readNote } from "../../tests/reference/log.ts";
import { amendedTallyFixture } from "../../tests/amended-tally-fixture.ts";
import { chosenEngine, launchBrowser, type Page } from "../../tests/browser.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { districtsFixture } from "../../tests/districts-fixture.ts";
import { digest, signedReview } from "../../tests/review-fixture.ts";
import { witnessQuorumsFixture } from "../../tests/witness-quorums-fixture.ts";
import { compareCatalogues } from "../i18n/compare.ts";
import { checkPage } from "../../tests/accessibility.ts";
import { item } from "../../tests/helpers.ts";

async function checkpoint(page: Page, id: string, bytes: Buffer) {
  const { text, lines } = readNote(bytes);
  const { root, size } = readCheckpoint(text);
  const card = page.getByTestId(id);
  assert.equal(await card.getAttribute("data-root"), Buffer.from(root).toString("hex"), id);
  assert.equal(await card.getAttribute("data-size"), String(size), id);
  // Both elections have a single witness. A fresh signature changes its timestamp only.
  const signedAt = Buffer.from(item(lines, 1).signature).readBigUInt64BE();
  assert.equal(
    await card.locator("[data-signed-at]").getAttribute("data-signed-at"),
    String(signedAt),
    id,
  );
}

async function exercise(page: Page) {
  const url = pathToFileURL("build/wasm/compare.html").href;
  const unexpected: string[] = [];
  let workers = 0;
  page.on("worker", () => {
    workers++;
  });
  await page.context().setOffline(true);
  page.context().on("request", (request) => {
    const target = request.url();
    if (target !== url && !target.startsWith("blob:")) unexpected.push(target);
  });
  page.on("websocket", (socket) => unexpected.push(socket.url()));
  page.on("pageerror", (error) => unexpected.push(error.message));
  await page.goto(url);

  const field = (name: string) => page.getByTestId(name);
  const submit = field("compare");
  const status = field("status");
  const pick = (side: "left" | "right", buffer: Buffer) =>
    field(side).setInputFiles({
      name: side + ".bin",
      mimeType: "application/octet-stream",
      buffer,
    });
  async function fits() {
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "mobile overflow",
    );
  }
  async function idle() {
    assert.equal(await status.getAttribute("data-state"), "idle");
    assert.equal(await field("result").count(), 0);
  }
  async function compare(expected: "agreed" | "conflict" | "incomplete", reason?: string) {
    await submit.click();
    await field("result").waitFor({ state: "visible", timeout: 180_000 });
    assert.equal(
      await status.getAttribute("data-state"),
      expected,
      await field("result").innerText(),
    );
    if (reason) {
      assert.equal(await status.getAttribute("data-reason"), reason);
      assert.equal(await page.locator("[data-root]").count(), 0);
    }
    await fits();
  }

  const language = (locale: keyof typeof compareCatalogues) => page.locator("#language-" + locale);
  async function selected(locale: keyof typeof compareCatalogues) {
    const catalogue = compareCatalogues[locale];
    assert.equal(await page.locator("html").getAttribute("lang"), locale);
    assert.equal(await page.title(), catalogue.pageTitle);
    assert.equal(await page.locator("h1").innerText(), catalogue["intro.title"]);
    assert.equal(await language(locale).getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("[aria-pressed=true]").count(), 1);
    await fits();
  }
  async function switchTo(locale: keyof typeof compareCatalogues) {
    const before = workers;
    await language(locale).press("Enter");
    await selected(locale);
    assert(await language(locale).evaluate((el) => el.matches(":focus")));
    assert.equal(workers, before);
  }
  await status.waitFor();
  await selected("en");
  const tab = chosenEngine() === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await page.keyboard.press(tab);
  assert(await language("es").evaluate((el) => el.matches(":focus")));
  await page.keyboard.press("Enter");
  await selected("es");
  await checkPage(page, "Spanish comparison form");
  await idle();
  await fits();
  assert(await submit.isDisabled());
  const districts = districtsFixture();
  await field("mode").selectOption("test");
  await field("format").selectOption("SVT1");
  await pick("left", districts.valid);
  await pick("right", districts.freshWitness);
  await field("code").fill(districts.election);
  await field("pin").fill(districts.pin.slice(1));
  assert(await submit.isDisabled());
  await field("pin").fill(districts.pin);
  await field("code").fill("z".repeat(64));
  assert(await submit.isDisabled());
  await field("code").fill(districts.election);
  assert(await submit.isEnabled());
  // Construct the oversize file inside the page to avoid a large automation transfer.
  await field("right").evaluate((element) => {
    if (!(element instanceof HTMLInputElement)) throw Error("missing file input");
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(16 * 1024 * 1024 + 1)], "large.bin"));
    element.files = transfer.files;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert(await submit.isDisabled());
  await idle();
  await pick("right", districts.freshWitness);
  const sourceLabel = "Archivo {time} <norte>";
  await field("label/left").fill(sourceLabel);
  const started = page.waitForEvent("worker");
  await submit.click();
  await started;
  await field("cancel").waitFor();
  await switchTo("en");
  await field("cancel").press("Enter");
  await idle();

  await compare("agreed");
  const original = definitionLines("tests/fixtures/districts.txt");
  await checkpoint(page, "left-throughCanvass", item(original, 37));
  await checkpoint(page, "right-throughCanvass", item(original, 37));
  await checkpoint(page, "left-final", item(original, 58));
  await checkpoint(page, "right-final", item(original, 74));

  // Reformat the existing evidence. Do not rerun the verifier, remount
  // the file controls or translate user labels and signed identifiers.
  const left = field("left-final");
  const before = await field("left").inputValue();
  const details = left.locator("details");
  await details.locator("summary").click();
  const id = await details.locator("code").last().innerText();
  await switchTo("es");
  assert.equal(await status.innerText(), compareCatalogues.es["status.agreed"]);
  assert.equal(await field("left").inputValue(), before);
  assert.equal(await field("pin").inputValue(), districts.pin);
  assert.equal(await field("label/left").inputValue(), sourceLabel);
  assert(await field("result").getByText(sourceLabel, { exact: true }).isVisible());
  assert(await details.locator("code").last().isVisible());
  assert.equal(await details.locator("code").last().innerText(), id);
  await checkpoint(page, "left-final", item(original, 58));
  const timestamp = left.locator("[data-signed-at]");
  const formatted = await timestamp.evaluate((el) =>
    new Intl.DateTimeFormat("es", {
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(new Date(Number(el.getAttribute("data-signed-at")) * 1000)),
  );
  assert.equal(await timestamp.textContent(), formatted);
  await checkPage(page, "Spanish signed comparison");

  // These copies have identical history but different final quorums. At
  // 1,800,000,022 the right side's second witness is one second ahead.
  const quorum = witnessQuorumsFixture();
  const windowCheck = field("window");
  assert(!(await windowCheck.isChecked()));
  assert.equal(await field("window-result").count(), 0);
  await field("pin").fill(quorum.pin);
  await field("code").fill(quorum.election);
  await pick("left", quorum.valid);
  await pick("right", quorum.renewed);
  await windowCheck.check();
  assert(await submit.isDisabled());
  await field("now").fill("1800000022");
  await field("maxAge").fill("10");
  await field("futureSkew").fill("9007199254740992");
  assert(await submit.isDisabled());
  await field("futureSkew").fill("0");
  assert(await submit.isEnabled());
  await compare("agreed");
  async function windowResult(right: boolean) {
    assert(await field("window-result").isVisible());
    assert.equal(await field("window-result").getAttribute("data-satisfied"), String(right));
    assert.equal(await field("left-window").getAttribute("data-quorum"), "true");
    assert.equal(await field("right-window").getAttribute("data-quorum"), String(right));
    for (const side of ["left", "right"]) {
      assert.equal(
        await field(side + "-final")
          .locator("[data-signed-at]")
          .count(),
        2,
      );
    }
  }
  await windowResult(false);
  await checkPage(page, "Spanish witness window");
  await switchTo("en");
  await windowResult(false);
  assert.equal(await field("now").inputValue(), "1800000022");
  assert.equal(await field("futureSkew").inputValue(), "0");
  await switchTo("es");
  // Both lower and upper cutoffs are inclusive. The new clock policy must
  // clear the earlier verdict and require another check of the records.
  await field("futureSkew").fill("1");
  await idle();
  await compare("agreed");
  await windowResult(true);
  await windowCheck.uncheck();
  await idle();
  assert(await submit.isEnabled());

  const amended = amendedTallyFixture();
  await field("pin").fill(amended.pin);
  await idle();
  await field("code").fill(amended.election);
  await field("format").selectOption("SVX1");
  await pick("left", amended.valid);
  await pick("right", amended.accepted);
  await compare("conflict", "log.canvass-conflict");
  assert.equal(
    await field("result").locator("strong").innerText(),
    compareCatalogues.es["conflict.canvass"],
  );
  await checkPage(page, "Spanish comparison conflict");
  await pick("right", amended.wrongTotal);
  await idle();
  await windowCheck.check();
  for (const name of ["now", "maxAge", "futureSkew"]) {
    assert.equal(await field(name).inputValue(), "");
    await field(name).fill("0");
  }
  await compare("incomplete", "tally.combine");
  await checkPage(page, "Spanish verification refusal");
  await switchTo("en");
  assert.equal(await status.getAttribute("data-reason"), "tally.combine");
  assert.equal(await field("window-result").count(), 0);
  await windowCheck.uncheck();
  await pick("right", amended.valid);
  await idle();
  await compare("agreed");
  const history = definitionLines("tests/fixtures/amended-close.txt");
  for (const side of ["left", "right"]) {
    await checkpoint(page, side + "-throughCanvass", item(history, 64));
    await checkpoint(page, side + "-final", item(history, 99));
  }
  // Import the two source keys and fresh challenges from a separate reviewer file.
  // Each source signs its own completed copy. No network requests are available.
  const requireSources = field("signed");
  const requestFile = (buffer: Buffer) =>
    field("request-file").setInputFiles({
      name: "kept-request.svr",
      mimeType: "application/octet-stream",
      buffer,
    });
  await requireSources.check();
  await pick("right", Buffer.alloc(0));
  assert(await submit.isDisabled());
  await field("format").selectOption("SVT1");
  await field("pin").fill(quorum.pin);
  await field("code").fill(quorum.election);
  const approvals = signedReview(quorum, false, quorum.renewed);
  await requestFile(approvals.policy.subarray(0, 29));
  assert((await field("request-file").getAttribute("aria-invalid")) === "true");
  assert(await submit.isDisabled());
  await requestFile(approvals.policy);
  await pick("left", approvals.left);
  await field("right").setInputFiles([]);
  assert(await submit.isDisabled());
  assert.equal(await status.innerText(), compareCatalogues.en["delivery.prompt"]);
  await pick("right", approvals.right);
  await compare("agreed");
  assert.equal(await field("window-result").getAttribute("data-satisfied"), "true");
  for (const [side, pos] of [
    ["left", 29],
    ["right", 2110],
  ] as const) {
    assert(
      (await field(side + "-delivery").innerText()).includes(
        digest(approvals.policy.subarray(pos, pos + 2049)).toString("hex"),
      ),
    );
  }
  await switchTo("es");
  assert(
    (await field("right-delivery").innerText()).includes(compareCatalogues.es["delivery.timely"]),
  );
  await checkPage(page, "Spanish authenticated source deliveries");
  await pick("right", approvals.left);
  await compare("incomplete", "source.signature");
  assert(
    (await field("result").innerText()).includes(compareCatalogues.es["result.source.signature"]),
  );
  await pick("right", approvals.right);
  await field("pin").fill("f".repeat(64));
  await compare("incomplete", "source.signature");
  await field("pin").fill(amended.pin);
  await field("format").selectOption("SVX1");
  await field("code").fill(amended.election);
  const invalid = signedReview(amended, true, amended.wrongTotal);
  await requestFile(invalid.policy);
  await pick("left", invalid.left);
  await pick("right", invalid.right);
  await compare("incomplete", "tally.combine");
  const conflicting = signedReview(amended, true, amended.accepted);
  await requestFile(conflicting.policy);
  await pick("left", conflicting.left);
  await pick("right", conflicting.right);
  await compare("conflict", "log.canvass-conflict");
  // Check the delivery time separately from the final quorum times.
  const stale = signedReview(quorum, false, quorum.renewed, 1800000000);
  await field("format").selectOption("SVT1");
  await field("pin").fill(quorum.pin);
  await field("code").fill(quorum.election);
  await requestFile(stale.policy);
  await pick("left", stale.left);
  await pick("right", stale.right);
  await compare("agreed");
  for (const side of ["left", "right"]) {
    assert.equal(await field(side + "-window").getAttribute("data-quorum"), "true");
    assert.equal(await field(side + "-delivery").getAttribute("data-current"), "false");
  }
  assert.equal(await field("window-result").getAttribute("data-satisfied"), "false");
  await switchTo("en");
  assert(
    (await field("window-result").innerText()).includes(compareCatalogues.en["delivery.failure"]),
  );
  await requireSources.uncheck();
  await field("mode").selectOption("live");
  await idle();
  await windowCheck.check();
  await field("now").fill("1");
  await field("reset").click();
  assert(!(await windowCheck.isChecked()));
  await idle();
  for (const name of ["mode", "format", "pin", "code", "left", "right"]) {
    assert.equal(await field(name).inputValue(), "", name);
  }
  assert(await submit.isDisabled());
  assert.deepEqual(unexpected, []);
}

const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  await exercise(await browser.newPage({ locale: "en-US", viewport: { width: 320, height: 700 } }));
  console.log(
    chosenEngine() + ": offline comparison, cancellation, both signed views and refusals passed",
  );
} finally {
  await browser.close();
}
