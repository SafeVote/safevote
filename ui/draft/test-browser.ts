// Trusted, synthetic local fixture only. Count unexpected activity without
// recording browser messages, URLs, private selections or worker inputs.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { checkPage } from "../../tests/accessibility.ts";
import { chosenEngine, launchBrowser } from "../../tests/browser.ts";
import type { State } from "./session.ts";

declare global {
  interface Window {
    practiceProbe: { started: number; stopped: number; draws: number; forbidden: number };
  }
}

const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const url = pathToFileURL("build/wasm/draft.html").href;
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 320, height: 700 },
  });
  let unexpected = 0;
  context.on("request", (request) => {
    if (
      request.url() !== url &&
      !request.url().startsWith("blob:") &&
      !request.url().startsWith("data:font/")
    )
      unexpected++;
  });
  const page = await context.newPage();
  page.on("console", () => unexpected++);
  page.on("pageerror", () => unexpected++);
  page.on("websocket", () => unexpected++);
  await page.addInitScript(() => {
    const probe = { started: 0, stopped: 0, draws: 0, forbidden: 0 };
    window.practiceProbe = probe;
    globalThis.Worker = class extends Worker {
      constructor(path: URL | string, options?: WorkerOptions) {
        super(path, options);
        probe.started++;
      }
      override terminate() {
        probe.stopped++;
        super.terminate();
      }
    };
    const draw = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = <T extends ArrayBufferView>(dest: T): T => {
      if (dest?.byteLength === 32) probe.draws++;
      return draw(dest);
    };
    for (const [target, keys] of [
      [window, ["localStorage", "sessionStorage", "indexedDB", "caches"]],
      [navigator, ["storage", "mediaDevices", "credentials"]],
      [document, ["cookie"]],
    ] as const) {
      for (const key of keys)
        Object.defineProperty(target, key, {
          get() {
            probe.forbidden++;
            throw Error("unexpected API");
          },
        });
    }
  });
  await page.goto(url);
  const control = (name: string) => page.getByTestId(name);
  async function phase(status: State["status"]) {
    await page
      .locator(`[data-status="${status}"], [data-status="error"]`)
      .waitFor({ timeout: 130000 });
    assert.equal(await page.locator("[data-status]").getAttribute("data-status"), status);
    assert.equal(page.url(), url);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (status !== "opening")
      assert(await page.evaluate(() => document.activeElement?.tagName === "H1"));
    if (status !== "review" && status !== "choosing") {
      assert.equal(await page.locator("input,[data-testid^='answer/']").count(), 0);
    }
  }
  const counts = () => page.evaluate(() => window.practiceProbe);
  await phase("opening");
  await checkPage(page, "practice opening");
  assert.deepEqual(await counts(), { started: 0, stopped: 0, draws: 0, forbidden: 0 });
  await control("start").click();
  await phase("loading");
  await control("cancel").click();
  await phase("opening");
  await control("start").click();
  await phase("choosing");
  await checkPage(page, "practice choices");
  assert(await control("prepare").isDisabled());
  assert.equal(await page.locator("input:checked").count(), 0);
  const ids = await page
    .locator("input")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-testid")));
  assert.deepEqual(ids, ["toggle/city/no", "toggle/city/yes", "skip/city"]);
  const yes = control("toggle/city/yes");
  await yes.focus();
  await page.keyboard.press("Space");
  assert(await yes.isChecked());
  assert(await control("prepare").isEnabled());
  await control("prepare").click();
  await phase("review");
  await checkPage(page, "practice review");
  const answer = control("answer/city");
  assert.equal(await answer.locator("strong").count(), 1);
  assert((await answer.locator("strong").textContent()) === "yes", "incorrect signed option label");
  await control("edit").click();
  await phase("choosing");
  assert(await yes.isChecked());
  await control("skip/city").check();
  assert(!(await yes.isChecked()));
  await control("prepare").click();
  await phase("review");
  assert.equal(await answer.locator("strong").count(), 0);
  assert(await answer.locator("span").isVisible());
  await control("confirm").click();
  await phase("done");
  await checkPage(page, "practice completed");
  assert.deepEqual(await counts(), { started: 5, stopped: 5, draws: 2, forbidden: 0 });

  await control("start").click();
  await phase("choosing");
  assert.equal(await page.locator("input:checked").count(), 0);
  await control("toggle/city/no").check();
  await control("prepare").click();
  await phase("preparing");
  // Preparation starts before the asynchronous seed check. Exercise the
  // page exit with a live worker, after that check has succeeded.
  await page.waitForFunction(() => window.practiceProbe.started === 7);
  await page.evaluate(() => {
    if (window.practiceProbe.stopped !== 6) throw Error("expected one live draft worker");
    window.dispatchEvent(new Event("pagehide"));
  });
  await phase("opening");
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await phase("opening");
  assert.deepEqual(await counts(), { started: 7, stopped: 7, draws: 3, forbidden: 0 });

  // The same account is eligible on both sides of a title and column amendment.
  await control("start-update").click();
  await phase("choosing");
  const title = page.locator("legend bdi");
  assert.equal(await title.textContent(), "Measure");
  assert.equal(await control("amendments").count(), 0);
  assert.equal(await control("updated").count(), 0);
  await yes.check();
  await control("prepare").click();
  await phase("review");
  assert.equal(await answer.locator("strong").textContent(), "yes");
  await control("confirm").click();
  await phase("refreshing");
  assert.deepEqual(await counts(), { started: 10, stopped: 9, draws: 4, forbidden: 0 });
  await phase("choosing");
  assert(await control("updated").isVisible());
  assert.equal(await title.textContent(), "Corrected measure");
  const changes = await control("amendments").innerText();
  for (const expected of [
    '"Measure"',
    '"Corrected measure"',
    "preserves earlier marks",
    "earlier marks in this contest are void",
    'changed identifier from "yes" to "no"',
  ])
    assert(changes.includes(expected), expected);
  assert.equal(await page.locator("input:checked").count(), 0);
  assert(await control("prepare").isDisabled());
  await checkPage(page, "practice updated");
  await control("toggle/city/no").check();
  await control("prepare").click();
  await phase("review");
  assert(await control("updated").isVisible());
  assert.equal(await answer.locator("strong").textContent(), "no");
  await control("confirm").click();
  await phase("done");
  assert.deepEqual(await counts(), { started: 12, stopped: 12, draws: 5, forbidden: 0 });

  // A new key requires explicit confirmation and a fresh, unmarked ballot.
  await control("reset").click();
  await phase("opening");
  await control("start-reissue").click();
  await phase("choosing");
  await yes.check();
  await control("prepare").click();
  await phase("review");
  await control("confirm").click();
  await phase("reissued");
  await checkPage(page, "practice key replaced");
  assert.deepEqual(await counts(), { started: 15, stopped: 15, draws: 6, forbidden: 0 });
  assert.equal(await control("confirm").count(), 0);
  await control("use-replacement").click();
  await phase("choosing");
  assert.equal(await page.locator("input:checked").count(), 0);
  assert(await control("prepare").isDisabled());
  await control("toggle/city/no").check();
  await control("prepare").click();
  await phase("review");
  assert.equal(await answer.locator("strong").textContent(), "no");
  await control("confirm").click();
  await phase("done");
  assert.deepEqual(await counts(), { started: 18, stopped: 18, draws: 7, forbidden: 0 });

  // A freeze can arrive with a private review on screen. A cached page
  // can also leave while the worker is still retiring before refresh.
  for (const stage of ["review", "retiring"] as const) {
    const before = await counts();
    await control("start").click();
    await phase("choosing");
    assert.equal(await page.locator("input:checked").count(), 0);
    await yes.check();
    await control("prepare").click();
    await phase("review");
    const live = await counts();
    assert.equal(live.started, before.started + 2);
    assert.equal(live.stopped, live.started - 1);
    const interrupted = await control("confirm").evaluate((button, at) => {
      // One task: the worker cannot deliver its cancellation reply between
      // the click and pagehide. No timer or changes to document.hidden.
      if (at === "retiring" && button instanceof HTMLButtonElement) button.click();
      const root = document.querySelector("[data-status]");
      const status = root?.getAttribute("data-status");
      if (at === "review") document.dispatchEvent(new Event("freeze"));
      else window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      return {
        status,
        cleared: root?.getAttribute("data-status"),
        stopped: window.practiceProbe.stopped,
      };
    }, stage);
    assert.deepEqual(interrupted, { status: stage, cleared: "opening", stopped: live.started });
    await phase("opening");
    await page.evaluate((at) => {
      if (at === "review") document.dispatchEvent(new Event("resume"));
      else window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    }, stage);
    await phase("opening");
    assert.deepEqual(await counts(), { ...live, stopped: live.started });
  }

  // A missing entropy source must not create a worker or offer review.
  await control("start").click();
  await phase("choosing");
  assert.equal(await page.locator("input:checked").count(), 0);
  await page.evaluate(() => {
    crypto.getRandomValues = () => {
      throw Error("entropy unavailable");
    };
  });
  await yes.check();
  await control("prepare").click();
  await phase("error");
  await checkPage(page, "practice failed");
  assert.deepEqual(await counts(), { started: 23, stopped: 23, draws: 9, forbidden: 0 });
  // A faulty source repeats a whole, nonconstant seed across edits. The
  // second review must fail before another private worker sees the draft.
  await page.evaluate(() => {
    crypto.getRandomValues = <T extends ArrayBufferView>(dest: T): T => {
      if (!(dest instanceof Uint8Array) || dest.length !== 32) throw Error("unexpected draw");
      window.practiceProbe.draws++;
      for (let i = 0; i < dest.length; i++) dest[i] = i;
      return dest;
    };
  });
  await control("start").click();
  await phase("choosing");
  await yes.check();
  await control("prepare").click();
  await phase("review");
  await control("edit").click();
  await phase("choosing");
  await control("toggle/city/no").check();
  const beforeRepeat = await counts();
  await control("prepare").click();
  await phase("error");
  assert.deepEqual(await counts(), { ...beforeRepeat, draws: beforeRepeat.draws + 1 });
  assert.equal(await control("confirm").count(), 0);
  assert.equal(unexpected, 0);
  console.log(
    chosenEngine(),
    "offline practice verified selection, edit, skip, amendment, credential replacement, renewed review, retirement, foreground loss and entropy failure",
  );
} finally {
  await browser.close();
}
