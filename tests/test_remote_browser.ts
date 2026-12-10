// Optional real browser exercise. Point PLAYWRIGHT_CORE at the installed module entry point.
import assert from "node:assert/strict";
import { checkPage } from "./accessibility.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page, Route } from "playwright-core";
import { choiceName } from "../remote/client/format.ts";
import { setup, witness, seal, decrypt, tally, publish } from "../remote/operations.ts";
import { serve } from "../remote/server.ts";
import { B, read, signature } from "../remote/shared.ts";
import type { Served } from "../remote/server.ts";
import { createI18n, pseudoLocale } from "../ui/i18n/index.ts";
import { en as voterMessages } from "../ui/i18n/locales/en/voter.ts";
import { launchBrowser } from "./browser.ts";
import { credentialFileOf, localBox, parse, receiptOf, textOf } from "./helpers.ts";
const tmp = mkdtempSync(join(tmpdir(), "sv-web-"));
const root = tmp + "/test";
const pending = (route: Route): Promise<void> =>
  route.fulfill({ status: 202, json: { state: "pending" } });
const refuse =
  (error: string) =>
  (route: Route): Promise<void> =>
    route.fulfill({ status: 409, json: { error } });
// A proxy overwrites Date. The voting window should still follow the intake.
const serviceTime =
  (seconds: () => number) =>
  async (route: Route): Promise<void> => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        "safevote-intake-time": String(seconds()),
        date: new Date(0).toUTCString(),
      },
    });
  };
const phone = { width: 390, height: 844 };
// A code as the page writes it: groups of four, four groups to a line.
const grouped = (code: string): string =>
  (code.match(/.{1,16}/g) ?? []).map((line) => (line.match(/.{1,4}/g) ?? []).join(" ")).join("\n");
const fits = (target: Page): Promise<boolean> =>
  target.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// The controls on the page that a finger could miss: smaller than 44 CSS pixels
// in either direction. A link inside a sentence is exempt, as is the dot of an
// option whose whole label is the target.
const smallTargets = (target: Page): Promise<string[]> =>
  target.evaluate(() => {
    const controls = document.querySelectorAll(
      "button, a[href], summary, input, textarea, label.choice",
    );
    const small: string[] = [];
    for (const control of controls) {
      const { width, height } = control.getBoundingClientRect();
      if (width === 0 && height === 0) continue;
      if (control.matches(".choice input, p a, .skip")) continue;
      if (width < 44 || height < 44)
        small.push(
          `${control.tagName.toLowerCase()} "${(control.textContent || control.id).trim()}" ${Math.round(width)}x${Math.round(height)}`,
        );
    }
    return small;
  });
// A capture taken in the same moment as a viewport change can repeat part of the old frame.
const resized = async (target: Page, size: { width: number; height: number }): Promise<void> => {
  await target.setViewportSize(size);
  await target.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
};
// A button that has just changed colour is pictured in its new colour, not on the way there.
const settled = (target: Page): Promise<void> =>
  target.evaluate(async () => {
    const changing = document.getAnimations().filter((one) => one instanceof CSSTransition);
    await Promise.allSettled(changing.map((one) => one.finished));
  });
let srv: Served | undefined, browser: Browser | undefined;
try {
  const start = Math.floor(Date.now() / 1000) - 1;
  const { pin, stop } = await setup(root, { start, seconds: 600 });
  let now = start + 60;
  srv = await serve(root + "/intake", { port: 0, clock: () => now });
  const { origin } = srv;
  const passphrase = readFileSync(root + "/voters/1.pass", "utf8").trim();
  browser = await launchBrowser(process.env["CHROMIUM"]);
  const context = await browser.newContext({ viewport: phone, acceptDownloads: true });
  const page = await context.newPage();
  const failures: string[] = [];
  const mode = process.env["SV_WASM_TEST"];
  const wasm = mode === "1" || mode === "recount";
  let workers = 0;
  page.on("worker", () => {
    workers++;
  });
  const watch = (target: Page): void => {
    target.on("pageerror", (e) => failures.push(e.message));
    target.setDefaultTimeout(wasm ? 90000 : 10000);
  };
  watch(page);
  // A phone and a desktop picture of the screen, and a check that it still fits a 320px window.
  const shot = async (
    name: string,
    target: Page = page,
    desktop = name + "-desktop",
  ): Promise<void> => {
    await target.setViewportSize({ width: 320, height: 700 });
    assert(await fits(target), name + " reflows at 320px");
    assert.deepEqual(await smallTargets(target), [], name + " targets at 320px");
    await resized(target, phone);
    assert.deepEqual(await smallTargets(target), [], name + " targets on a phone");
    const folder = process.env["SV_SCREENSHOTS"];
    if (!folder) return;
    await target.evaluate(() => document.fonts.ready);
    await settled(target);
    await target.screenshot({ path: join(folder, name + ".png"), fullPage: true });
    await resized(target, { width: 1240, height: 850 });
    await target.screenshot({ path: join(folder, desktop + ".png"), fullPage: true });
    await resized(target, phone);
  };
  const click = (name: string, target: Page = page): Promise<void> =>
    target.getByRole("button", { name, exact: true }).click();
  const heading = (name: string, target: Page = page): Promise<void> =>
    target.getByRole("heading", { name, exact: true }).waitFor();
  const text = (words: string, target: Page = page): Promise<void> =>
    target.getByText(words, { exact: false }).first().waitFor();
  const buttons = (name: string, target: Page = page): Promise<number> =>
    target.getByRole("button", { name, exact: true }).count();
  // An answer to a question the page asks in its own dialog. The page acts on it once the dialog is gone.
  const answer = async (name: string, target: Page = page): Promise<void> => {
    const dialog = target.getByRole("dialog");
    await dialog.getByRole("button", { name, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await target.locator("#desk:not([aria-busy])").waitFor();
  };
  const asked = (title: string, target: Page = page): Promise<void> =>
    target.getByRole("dialog", { name: title, exact: true }).waitFor();
  const focusedId = (target: Page = page): Promise<string> =>
    target.evaluate(() => document.activeElement?.id ?? "");
  // The name of the form field that holds keyboard focus.
  const focusedField = (): Promise<string | null> =>
    page.evaluate(() => {
      const focused = document.activeElement;
      return focused instanceof HTMLInputElement ? focused.name : null;
    });
  // Whether closing or reloading the page now would ask the voter first.
  const guardsUnload = (target: Page = page): Promise<boolean> =>
    target.evaluate(() => {
      const leaving = new Event("beforeunload", { cancelable: true });
      dispatchEvent(leaving);
      return leaving.defaultPrevented;
    });
  // Where the page stands in the history entries it wrote.
  const position = async (): Promise<number> => {
    const at = await page.evaluate(() => {
      const state: unknown = history.state;
      return typeof state === "object" && state !== null && "at" in state ? state.at : undefined;
    });
    assert(typeof at === "number");
    return at;
  };
  const restored = async (positionToKeep: number): Promise<void> => {
    await page.waitForFunction((at) => {
      const state: unknown = history.state;
      return typeof state === "object" && state !== null && "at" in state && state.at === at;
    }, positionToKeep);
  };
  const opened = "Step 1 of 5 Cedar County rehearsal";
  const unlock = async (target: Page = page, label = "Open ballot"): Promise<void> => {
    await target.setInputFiles("#key", root + "/voters/1.json");
    await target.fill("#pass", passphrase);
    await click(label, target);
  };
  const open = async (method?: "notice"): Promise<void> => {
    await page.goto("about:blank");
    await page.goto(origin + (method === "notice" ? "/#pin=" + pin : ""));
    if (method !== "notice") {
      await page.getByText("I have a code instead of a link", { exact: true }).click();
      await page.fill("#pin", pin);
      await click("Find my election");
    }
    await heading(opened);
    await click("Continue");
    await unlock();
  };

  // The first screen points to the link. The code is the fallback behind a disclosure.
  await page.goto(origin);
  await heading("Find your ballot");
  await text("Open the link in your election notice.");
  assert.equal(await page.locator("#pin").isVisible(), false);
  for (const assurance of ["Secure", "Verifiable", "Proven", "Open source"])
    await page.getByRole("heading", { name: assurance, exact: true }).waitFor();
  assert.match(
    (await page.getByRole("link", { name: "How it works, step by step" }).getAttribute("href")) ??
      "",
    /^https:\/\/.+\/docs\/how-it-works\.md$/,
  );
  assert.equal(await buttons("Set up a key"), 1);
  assert.equal(await page.locator("header").getByRole("button").count(), 2);
  await checkPage(page, "voter home");
  await shot("voter-mobile", page, "voter");
  // What the voter still has to trust is one tap away, not hidden.
  await page.getByText("What still depends on trust?", { exact: true }).click();
  await text("Use a device you trust.");
  await shot("trust");
  await page.getByText("What still depends on trust?", { exact: true }).click();
  await page.getByText("I have a code instead of a link", { exact: true }).click();
  await page.locator("#pin").waitFor();
  // The code is written in groups of four, four groups to a line, as it is typed.
  await page.locator("#pin").pressSequentially("0123456789ABCDEF0");
  assert.equal(await page.inputValue("#pin"), "0123 4567 89ab cdef\n0");
  await text("17 of 64 characters");
  await page.locator("#pin").press("Backspace");
  await page.locator("#pin").press("Backspace");
  assert.equal(await page.inputValue("#pin"), "0123 4567 89ab cde");
  // A pasted link gives up the code it carries.
  await page.fill("#pin", "https://vote.example/#pin=" + pin);
  assert.equal(await page.inputValue("#pin"), grouped(pin));
  await text("64 of 64 characters");
  await checkPage(page, "election code entry");
  await shot("code");
  // A wrong code is reported at the field, and no key is asked for.
  await page.fill("#pin", "0".repeat(64));
  assert.equal(await page.inputValue("#pin"), grouped("0".repeat(64)));
  await page.locator("#pin").press("Enter");
  await page.locator("#pin-error").getByText("The election code does not match.").waitFor();
  assert.equal(await page.getAttribute("#pin", "aria-invalid"), "true");
  assert.match((await page.getAttribute("#pin", "aria-describedby")) ?? "", /\bpin-error\b/);
  assert.equal(await focusedId(), "pin");
  assert.equal(await page.locator("#key").count(), 0);
  await checkPage(page, "wrong election code");
  await shot("code-wrong");
  // A failure that belongs to no field is reported beside the button that was pressed.
  await page.fill("#pin", pin);
  await page.route("**/election", (route) => route.abort(), { times: 1 });
  await click("Find my election");
  await page.locator("#error").getByText("We couldn’t reach the election service.").waitFor();
  assert.equal(await focusedId(), "error");
  assert.equal(await page.locator("#error + .actions #find").count(), 1);
  assert.equal(await page.inputValue("#pin"), grouped(pin));

  // A link that names another election, or a service that cannot be reached, each say so and keep a way on.
  await page.goto("about:blank");
  await page.goto(origin + "/#pin=" + "0".repeat(64));
  await heading("We couldn’t open this election");
  await text("This link does not match the election on this website.");
  assert.equal(await page.locator("#key").count(), 0);
  // The same link would get the same answer, so only the code is offered.
  assert.equal(await buttons("Try again"), 0);
  await checkPage(page, "link for another election");
  await shot("link-wrong");
  await click("Enter a code instead");
  await heading("Find your ballot");
  assert.equal(await page.inputValue("#pin"), grouped("0".repeat(64)));
  await page.goto("about:blank");
  await page.route("**/election", (route) => route.abort(), { times: 1 });
  await page.goto(origin + "/#pin=" + pin);
  await heading("We couldn’t open this election");
  await text("We couldn’t reach the election service.");
  await shot("link-unreachable");
  await click("Try again");
  await heading(opened);
  await click("This is not my election");
  await heading("Find your ballot");
  assert.equal(await page.evaluate(() => location.hash), "");
  await page.getByText("I have a code instead of a link", { exact: true }).click();

  // An older phone or an embedded web view: no URL.canParse and no site storage.
  // The organizer link still appears, and a voter who cannot keep a retry copy
  // is told so before anything is sent, not that the key is wrong.
  const older = await browser.newContext({ viewport: phone });
  await older.addInitScript(() => {
    Reflect.deleteProperty(URL, "canParse");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: null });
  });
  await older.route("**/directory", (route) =>
    route.fulfill({ status: 200, json: { organizerUrl: "https://organizer.example/" } }),
  );
  const olderPage = await older.newPage();
  watch(olderPage);
  await olderPage.goto(origin + "/#pin=" + pin);
  await olderPage.locator('#organizer[href="https://organizer.example/"]').waitFor();
  await heading(opened, olderPage);
  await click("Continue", olderPage);
  await unlock(olderPage);
  await text("This browser can’t keep a copy of your ballot to send again.", olderPage);
  await older.close();

  // Another language. The election’s own names stay as the election wrote them.
  // The blank choice that the protocol adds to each contest is named by the catalogue.
  const words = createI18n({ en: voterMessages }, { locale: pseudoLocale });
  const blank = words.t("ballot.blank");
  assert.notEqual(blank, "Leave blank");
  const translated = await browser.newContext({
    viewport: phone,
    storageState: {
      cookies: [],
      origins: [{ origin, localStorage: [{ name: "sv.locale", value: pseudoLocale }] }],
    },
  });
  const foreign = await translated.newPage();
  watch(foreign);
  await foreign.goto(origin + "/#pin=" + pin);
  await click(words.t("open.continue"), foreign);
  await unlock(foreign, words.t("unlock.open"));
  await foreign.locator("#race-1").waitFor();
  const last = foreign.locator("label.choice:last-of-type span");
  assert.deepEqual(await last.allInnerTexts(), [blank, blank]);
  await foreign.getByLabel("River Chen", { exact: true }).waitFor();
  await foreign.locator("#race-0").getByLabel(blank, { exact: true }).check();
  await foreign.getByLabel("Yes", { exact: true }).check();
  await click(words.t("mark.review"), foreign);
  await foreign.locator(".review-row").first().waitFor();
  assert.deepEqual(await foreign.locator(".review-row strong").allInnerTexts(), [blank, "Yes"]);
  await foreign.close();
  // A contest that offers those same words as a choice of its own keeps the
  // protocol’s name for the choice it adds, so that no two choices read alike.
  assert.equal(choiceName(["Yes", "En blanco", "Leave blank"], 2, "En blanco"), "Leave blank");
  assert.equal(choiceName(["Yes", "No", "Leave blank"], 2, "En blanco"), "En blanco");
  assert.equal(choiceName(["Yes", "No", "Leave blank"], 1, "En blanco"), "No");

  // The voting window is checked before the key is asked for. Each side of it has its own screen.
  let serviceNow = start - 3600;
  const timed = await browser.newContext({ viewport: phone, acceptDownloads: true });
  await timed.route(
    "**/election",
    serviceTime(() => serviceNow),
  );
  const early = await timed.newPage();
  watch(early);
  await early.goto(origin + "/#pin=" + pin);
  await heading("Voting has not opened yet", early);
  await text("Cedar County rehearsal", early);
  assert.equal(await early.locator("#key").count(), 0);
  assert.equal(await buttons("Continue", early), 0);
  assert.equal(await early.locator(".steps").count(), 0);
  await checkPage(early, "voting not open yet");
  await shot("not-open", early);
  await click("Check again", early);
  await text("Voting has still not opened.", early);
  serviceNow = start + 60;
  await click("Check again", early);
  await heading(opened, early);
  await text("Voting is open.", early);
  serviceNow = stop + 60;
  await early.reload();
  await heading("Voting has closed", early);
  assert.equal(await early.locator("#key").count(), 0);
  assert.equal(await buttons("Continue", early), 0);
  await checkPage(early, "voting closed");
  await shot("closed", early);
  // After the close the key still asks the service for a receipt. This one has sent nothing.
  await click("Get my receipt again", early);
  await heading("Get your receipt again", early);
  assert.equal(await early.locator(".steps").count(), 0);
  await checkPage(early, "receipt after the close");
  await shot("recover", early);
  await unlock(early, "Get my receipt");
  await heading("No ballot from this voting key", early);
  await checkPage(early, "no ballot after the close");
  await shot("recover-none", early);
  await click("Back to the election", early);
  await heading("Voting has closed", early);
  await early
    .locator("#desk")
    .getByRole("button", { name: "Check a receipt", exact: true })
    .click();
  await heading("Check a receipt", early);
  assert.equal(await early.inputValue("#pin"), grouped(pin));
  // The saved record is an extra, so its field stays folded away online.
  assert.equal(await early.locator("#record").isVisible(), false);
  await click("Check result", early);
  await text("but the result is not published yet", early);
  await checkPage(early, "result not published");
  await shot("check", early);

  // Step 1: the election, whether voting is open, and why voting this way is safe.
  // A code file fills the field in place of typing.
  await page.setInputFiles("#code-file", root + "/public/fingerprint.txt");
  await click("Find my election");
  await heading(opened);
  assert.equal(await focusedId(), "heading");
  assert.equal(await page.locator(".steps [aria-current=step] .name").innerText(), "Open");
  assert.equal(await page.locator(".steps li").count(), 5);
  await text("Step 1, Open: this step");
  await text("Voting is open. It closes");
  await page.getByRole("heading", { name: "How your vote is protected", exact: true }).waitFor();
  await checkPage(page, "election opened");
  await shot("open");
  await page.getByText("Compare the election code", { exact: true }).click();
  assert.equal(await page.locator(".code-groups").textContent(), pin);
  assert.equal(await page.locator(".code-groups span").count(), 16);
  await shot("open-code");
  // The skip link moves focus without writing a new address.
  await page.locator("#skip").focus();
  await page.keyboard.press("Enter");
  assert.equal(await focusedId(), "heading");
  assert.equal(await page.evaluate(() => location.hash), "#pin=" + pin);
  await click("Continue");

  // Back and Forward move between the steps, and so does the page’s own way back.
  await heading("Step 2 of 5 Unlock your ballot");
  await page.goBack();
  await heading(opened);
  await page.goForward();
  await heading("Step 2 of 5 Unlock your ballot");
  await click("Go back");
  await heading(opened);
  await click("Continue");

  // Step 2: every problem is named at its field, and several are listed at the top.
  await heading("Step 2 of 5 Unlock your ballot");
  await click("Open ballot");
  await page.locator("#problems").getByText("There are 2 problems").waitFor();
  assert.equal(await focusedId(), "problems");
  await page.locator("#key-error").getByText("Choose your voting key file").waitFor();
  await page.locator("#pass-error").getByText("Enter the passphrase").waitFor();
  assert.equal(await page.getAttribute("#key", "aria-invalid"), "true");
  await checkPage(page, "unlock problems");
  await shot("unlock-problems");
  await page.locator("#problems").getByRole("button").nth(1).click();
  assert.equal(await focusedId(), "pass");
  // The passphrase can be shown, and it stays in the field after a wrong try.
  await page.setInputFiles("#key", root + "/voters/1.json");
  await page.fill("#pass", "not the synthetic phrase");
  assert.equal(await page.getAttribute("#pass", "type"), "password");
  await click("Show passphrase");
  assert.equal(await page.getAttribute("#pass", "type"), "text");
  await click("Hide passphrase");
  assert.equal(await page.getAttribute("#pass", "type"), "password");
  await page.locator("#pass").press("Enter");
  await page.locator("#pass-error").getByText("We couldn’t open your voting key.").waitFor();
  assert.equal(await page.inputValue("#pass"), "not the synthetic phrase");
  assert.equal(await focusedId(), "pass");
  assert.equal(await page.locator("#problems").count(), 0);
  await shot("unlock");
  await page.fill("#pass", passphrase);
  // The key opened. Sign a stale request once, then a request whose nonce changes in transit.
  // The real service distinguishes these refusals. Neither means the passphrase was wrong.
  await page.evaluate(() => {
    const sign = SafeVoteBox.statusRequest;
    SafeVoteBox.statusRequest = (e, credential) => {
      SafeVoteBox.statusRequest = async (vote, key) => {
        SafeVoteBox.statusRequest = sign;
        const proof = await sign(vote, key);
        proof[2] = "00".repeat(32);
        return proof;
      };
      return sign(e, credential, Math.floor(Date.now() / 1000) - 300);
    };
  });
  for (const reason of [
    "Check the date and time on your device",
    "The election service couldn’t verify the request to check your ballot",
  ]) {
    await click("Open ballot");
    await page.locator("#error").getByText(reason).waitFor();
    assert.equal(await focusedId(), "error");
    assert.equal(await page.getAttribute("#pass", "aria-invalid"), null);
    assert.equal(await page.inputValue("#pass"), passphrase);
  }
  await click("Open ballot");

  // Step 3: a skipped contest is marked on its group.
  await heading("Step 3 of 5 Mark your ballot");
  assert.equal(await focusedId(), "heading");
  await checkPage(page, "marking the ballot");
  assert.equal(await guardsUnload(), false);
  await click("Review ballot");
  await page.locator("#problems").getByText("There are 2 problems").waitFor();
  await page
    .locator("#problems")
    .getByText("Representative: choose one option, or choose Leave blank.")
    .waitFor();
  assert.equal(await focusedId(), "problems");
  assert.equal(await page.getAttribute("#race-0", "aria-invalid"), "true");
  assert.equal(await page.getAttribute("#race-1", "aria-invalid"), "true");
  await checkPage(page, "skipped contests");
  await shot("ballot-problems");
  await page.getByLabel("River Chen").check();
  assert.equal(await page.getAttribute("#race-0", "aria-invalid"), null);
  await click("Review ballot");
  await page
    .locator("#race-1 #race-1-error")
    .getByText("Choose one option, or choose Leave blank.")
    .waitFor();
  assert.equal(await page.getAttribute("#race-1", "aria-invalid"), "true");
  assert.equal(await page.getAttribute("#race-1", "aria-describedby"), "race-1-error");
  assert.equal(await page.locator("#problems").count(), 0);
  assert.equal(await focusedField(), "race1");
  await page.getByLabel("Yes").check();
  assert.equal(await page.locator("#race-1-error").count(), 0);
  await shot("ballot");
  // Marks that have not been sent are guarded against a reload or a closed tab.
  assert.equal(await guardsUnload(), true);
  await click("Review ballot");

  // Step 4. Back returns to marking and keeps every mark.
  await heading("Step 4 of 5 Review your choices");
  await shot("review");
  await page.goBack();
  await heading("Step 3 of 5 Mark your ballot");
  assert(await page.getByLabel("River Chen").isChecked());
  assert(await page.getByLabel("Yes").isChecked());
  // Forward cannot bring back a sealed draft that was dropped.
  const marking = await position();
  await page.goForward();
  await restored(marking);
  await heading("Step 3 of 5 Mark your ballot");
  await click("Review ballot");
  await heading("Step 4 of 5 Review your choices");
  await click("Back to ballot");
  await heading("Step 3 of 5 Mark your ballot");
  assert(await page.getByLabel("River Chen").isChecked());
  await click("Review ballot");
  await click("Edit Representative");
  await heading("Step 3 of 5 Mark your ballot");
  assert.equal(await focusedField(), "race0");
  assert(await page.getByLabel("River Chen").isChecked());
  // Leaving the ballot asks first, from the page’s own buttons and from Back.
  await click("Check a receipt");
  await asked("Leave your ballot?");
  await checkPage(page, "leave ballot question");
  await shot("leave-ballot");
  await answer("Stay on my ballot");
  await heading("Step 3 of 5 Mark your ballot");
  await page.goBack();
  await asked("Leave your ballot?");
  await answer("Stay on my ballot");
  await restored(marking);
  await heading("Step 3 of 5 Mark your ballot");
  assert(await page.getByLabel("Yes").isChecked());
  const beforeDraft = workers;
  await click("Review ballot");
  await page.getByText("Test that this device recorded my choices", { exact: true }).click();
  await checkPage(page, "review and challenge");
  if (mode === "1")
    assert(workers >= beforeDraft + 2, "sealing and the proof check use separate workers");
  else assert.equal(workers, beforeDraft, "classic drafts require no worker");
  // Keep the check open across Back. Neither history nor a second click may
  // let this draft be sent. Only public ciphertext components are compared.
  const reviewAt = await position();
  await page.evaluate(() => {
    const box = SafeVoteBox;
    const check = box.challengeDraft;
    const prepare = box.prepare;
    box.challengeDraft = async (e, draft, choices) => {
      const rows = draft.openings.slice();
      const used = new Set(draft.body[2].flatMap(([bits]) => bits.map(([[a]]) => a.join(""))));
      box.prepare = async (...args) => {
        const fresh = await prepare(...args);
        const released = !draft.openings.length && rows.every((r) => r.every((n) => n === 0n));
        const distinct = fresh.body[2].every(([bits]) =>
          bits.every(([[a]]) => !used.has(a.join(""))),
        );
        if (released && distinct) document.body.dataset["resealed"] = "yes";
        box.prepare = prepare;
        return fresh;
      };
      await new Promise<void>((resolve) => {
        addEventListener("continue-check", () => resolve(), { once: true });
      });
      await check(e, draft, choices);
    };
  });
  const beforeChallenge = workers;
  await click("Check and discard draft");
  assert(await page.getByRole("button", { name: "Cast ballot", exact: true }).isDisabled());
  await page.goBack();
  await restored(reviewAt);
  assert(await page.getByRole("button", { name: "Cast ballot", exact: true }).isDisabled());
  await page.evaluate(() => dispatchEvent(new Event("continue-check")));
  await text("The draft matched");
  if (mode === "1") assert(workers > beforeChallenge, "a challenge must recheck the draft in Lean");
  else assert.equal(workers, beforeChallenge, "classic challenges require no worker");
  await heading("Step 3 of 5 Mark your ballot");
  await click("Review ballot");
  await heading("Step 4 of 5 Review your choices");
  assert.equal(await page.evaluate(() => document.body.dataset["resealed"]), "yes");
  // A draft that does not open to the voter’s choices stops the ballot. Nothing is sent, and there is a way to start again.
  await page.evaluate(() =>
    Reflect.set(SafeVoteBox, "challengeDraft", () => Promise.reject(new Error("invalid-draft"))),
  );
  await page.getByText("Test that this device recorded my choices", { exact: true }).click();
  await click("Check and discard draft");
  await heading("The draft failed its check");
  await text("Nothing was sent.");
  await text("The draft did not match your choices.");
  assert.equal(await guardsUnload(), false);
  await checkPage(page, "failed draft check");
  await shot("draft-failed");
  await page.goBack();
  await heading(opened);
  await page.goForward();
  await heading(opened);
  await open();
  await page.getByLabel("River Chen").check();
  await page.getByLabel("Yes").check();
  await click("Review ballot");

  // Sending has a screen of its own. The way to send again appears only when sending fails.
  const lost = Promise.withResolvers<undefined>();
  await page.route(
    "**/cast",
    async (route) => {
      await route.fetch();
      await lost.promise;
      await route.abort();
    },
    { times: 1 },
  );
  await click("Cast ballot");
  await heading("Step 4 of 5 Sending your ballot");
  assert.equal(await buttons("Send again"), 0);
  assert.equal(await page.locator("#desk button").count(), 0);
  await checkPage(page, "sending the ballot");
  await shot("sending");
  lost.resolve(undefined);
  await heading("Step 4 of 5 We are not sure your ballot arrived");
  await text("We couldn’t reach the election service, or its answer did not arrive.");
  await text("This cannot create a second vote.");
  assert.equal(await focusedId(), "heading");
  await checkPage(page, "delivery not confirmed");
  await shot("retry");
  await page.route("**/status", pending, { times: 1 });
  await open("notice");
  await heading("Step 5 of 5 Receipt pending");
  await checkPage(page, "pending delivery");
  await shot("pending");
  assert.equal(await buttons("Save receipt"), 0);
  await page.route("**/cast", pending, { times: 1 });
  await click("Check again");
  await text("The receipt is still not ready.");
  await text("Your sealed ballot is still saved on this device.");
  assert.equal(await buttons("Save receipt"), 0);
  await open();
  await heading("Step 4 of 5 We are not sure your ballot arrived");
  // A bogus receipt must not clear the exact retry or claim success.
  const saved = (): Promise<[string, string][]> =>
    page.evaluate(() =>
      Object.entries(localStorage).flatMap(([name, value]): [string, string][] =>
        name.startsWith("sv.pending.") && typeof value === "string" ? [[name, value]] : [],
      ),
    );
  const pendingBefore = await saved();
  assert.equal(pendingBefore.length, 1);
  // A saved copy that cannot be read is never sent. The voter is told, and can delete it to go on.
  const [kept] = pendingBefore;
  assert(kept);
  await page.evaluate((name) => localStorage.setItem(name, "{"), kept[0]);
  await open();
  await heading("The saved ballot cannot be read");
  await text("We couldn’t confirm the ballot saved on this device.");
  await checkPage(page, "unreadable saved ballot");
  await shot("damaged");
  await click("Delete the saved ballot from this device");
  await asked("Delete the saved ballot?");
  await answer("Keep the saved ballot");
  await heading("The saved ballot cannot be read");
  assert.equal((await saved()).length, 1);
  // Deleting it leads on to what the service holds from this voting key.
  await click("Delete the saved ballot from this device");
  await answer("Delete the saved ballot");
  await heading("Ballot received");
  assert.deepEqual(await saved(), []);
  await page.evaluate(([name, value]) => localStorage.setItem(name, value), kept);
  await open();
  await heading("Step 4 of 5 We are not sure your ballot arrived");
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
  await click("Send again");
  await text("The answer from the election service failed a check on this device.");
  assert.deepEqual(await saved(), pendingBefore);
  assert.equal(await page.getByRole("heading", { name: /Ballot received/ }).count(), 0);
  // A ballot the service turns away says so in its own words, and keeps a way on.
  await page.route("**/cast", refuse("outside-window"), { times: 1 });
  await click("Send again");
  await heading("Step 4 of 5 This ballot was not accepted");
  await text("The election service is not accepting ballots now.");
  assert.equal(await buttons("Send again"), 1);
  await page.route("**/cast", refuse("revision-conflict"), { times: 1 });
  await click("Send again");
  await text("The election service already holds a different ballot from this voting key.");
  assert.equal(await buttons("Send again"), 0);
  await checkPage(page, "ballot not accepted");
  await shot("refused");
  await click("Delete the saved ballot from this device");
  await asked("Delete the saved ballot?");
  await checkPage(page, "delete saved ballot question");
  await shot("delete-saved");
  await answer("Keep the saved ballot");
  assert.deepEqual(await saved(), pendingBefore);
  // Deleting it returns to the election and says what was done.
  await click("Delete the saved ballot from this device");
  await answer("Delete the saved ballot");
  await heading(opened);
  await text("The saved ballot was deleted from this device.");
  assert.deepEqual(await saved(), []);
  await page.evaluate(([name, value]) => localStorage.setItem(name, value), kept);
  await open();
  await click("Send again");

  // Step 5: the receipt is hard to lose.
  await heading("Step 5 of 5 Ballot received");
  await checkPage(page, "signed receipt");
  assert.deepEqual(await saved(), []);
  await text("open your ballot again with your voting key to get this receipt again");
  await shot("receipt");
  assert.equal(await guardsUnload(), true);
  await click("Finish");
  await asked("You have not saved your receipt");
  await checkPage(page, "unsaved receipt question");
  await shot("leave-receipt");
  await answer("Go back and save it");
  await heading("Step 5 of 5 Ballot received");
  await page.goBack();
  await asked("You have not saved your receipt");
  await answer("Go back and save it");
  await heading("Step 5 of 5 Ballot received");
  const [download] = await Promise.all([page.waitForEvent("download"), click("Save receipt")]);
  const receiptFile = download.suggestedFilename();
  assert.match(receiptFile, /^safevote-receipt-cedar-county-rehearsal-\d{4}-\d\d-\d\d\.json$/);
  await page.locator("#saved").getByText(`Saved as ${receiptFile}.`).waitFor();
  assert.equal(await buttons("Save again"), 1);
  assert.equal(await buttons("Save receipt"), 0);
  assert.equal(await guardsUnload(), false);
  await shot("receipt-saved");
  await download.saveAs(tmp + "/ticket.json");
  await page.getByText("Receipt details", { exact: true }).click();
  assert.equal(await page.locator(".code-groups span").count(), 16);
  await shot("receipt-details");
  // The service holds a pending ballot but this device has no saved copy. Only the
  // current screen may use the opened key to ask again. Forward cannot recover it.
  await page.route("**/status", pending, { times: 3 });
  await open();
  await heading("Step 5 of 5 Receipt pending");
  await page.goBack();
  await heading("Step 2 of 5 Unlock your ballot");
  const lockedAt = await position();
  await page.goForward();
  await restored(lockedAt);
  await heading("Step 2 of 5 Unlock your ballot");
  assert.equal(await buttons("Check again"), 0);
  await unlock();
  await heading("Step 5 of 5 Receipt pending");
  await click("Check again");
  await text("The receipt is still not ready.");
  await click("Check again");
  await heading("Step 5 of 5 Ballot received");
  // A voter who comes back sees the ballot the service holds before anything else.
  await open();
  await heading("Ballot received");
  await text("This voting key has already sent a ballot. If you did not send it");
  assert.equal(await buttons("Save receipt"), 1);
  assert.equal(await guardsUnload(), false);
  await checkPage(page, "returning voter");
  await shot("returning");
  await click("Mark a new ballot");
  await heading("Step 3 of 5 Mark your ballot");
  await text("If you cast a new ballot, it replaces the earlier one.");
  await page.getByLabel("Alex Taylor").check();
  await page.getByLabel("No", { exact: true }).check();
  // Declining a typed election link must restore this ballot's URL before reload.
  const declineLink = async () => {
    await page.evaluate(() => {
      location.hash = "pin=" + "0".repeat(64);
    });
    await asked("Leave your ballot?");
    const entries = await page.evaluate(() => history.length);
    await answer("Stay on my ballot");
    await page.waitForFunction((expected) => location.hash === expected, "#pin=" + pin);
    assert.equal(await page.evaluate(() => history.length), entries);
    await heading("Step 3 of 5 Mark your ballot");
    assert(await page.getByLabel("Alex Taylor").isChecked());
  };
  await declineLink();
  // A reload asks first. After it the address still names the election.
  await page.reload();
  await heading(opened);
  await click("Continue");
  await unlock();
  await click("Mark a new ballot");
  await page.getByLabel("Alex Taylor").check();
  await page.getByLabel("No", { exact: true }).check();
  // The refused link made the ballot the first stop in this page's new history.
  await declineLink();
  assert.equal(await position(), 0);
  await click("Review ballot");
  await click("Cast replacement");
  await heading("Step 5 of 5 Ballot received");
  // With the ballot sent, nothing left behind this receipt can be shown.
  const sentAt = await position();
  assert.equal(sentAt, 1);
  await page.goBack();
  await restored(sentAt);
  assert.equal(await page.locator("dialog[open], #error").count(), 0);
  await heading("Step 5 of 5 Ballot received");
  // Before the count there is no result, and the page says when voting closes.
  await click("Check after the count");
  await asked("You have not saved your receipt");
  await answer("Leave without saving");
  await heading("Check a receipt");
  assert.equal(await page.inputValue("#pin"), grouped(pin));
  await click("Check result");
  await text("The result is not published yet. Voting closes");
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
  // A stalled record fetch must not lock the selected receipt into a pending check.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (url, init) => {
      if (url !== "/record") return original(url, init);
      window.fetch = original;
      document.body.dataset["recordFetch"] = "waiting";
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            document.body.dataset["recordFetch"] = "cancelled";
            reject(new DOMException("Cancelled", "AbortError"));
          },
          { once: true },
        );
      });
    };
  });
  await page.locator("#check").click();
  await page.waitForFunction(() => document.body.dataset["recordFetch"] === "waiting");
  await page.getByTestId("result.cancel").click();
  await page.waitForFunction(() => document.body.dataset["recordFetch"] === "cancelled");
  await page.locator("#check:enabled").waitFor();
  assert.equal(await page.locator("#error, table.totals").count(), 0);
  assert.equal(await page.inputValue("#pin"), grouped(pin));
  await click("Check result");
  await heading("Your ballot counted");
  assert.equal(await page.locator("table.totals").count(), 2);
  assert.equal(await page.locator("table.totals caption").first().innerText(), "Representative");
  assert.equal(await page.getByRole("row", { name: "Alex Taylor 1", exact: true }).count(), 1);
  await text("1 voter counted.");
  await text("2 ballots were received.");
  await text("Only the latest ballot from each voting key is counted.");
  await checkPage(page, "successful recount");
  await shot("counted");
  await click("Check another receipt");
  await click("Check result");
  await heading("The totals match the public record");
  // Back from a result returns to the form it came from.
  await page.goBack();
  await heading("Check a receipt");
  // Sign two conflicting claims with the rehearsal intake key. A result reached with Back
  // must save the receipt it checked, even after the selection changed.
  const intake = textOf(read(root + "/intake/key.json"));
  const election = localBox(srv).e;
  const tracker = "02".repeat(32);
  const disputed = async (slot: number, title: string) => {
    const message = await B.message(election, slot, start, tracker);
    const claim = [pin, String(slot), String(start), tracker, signature(intake, message)];
    await page.setInputFiles("#receipt", {
      name: "dispute.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(claim)),
    });
    await click("Check result");
    await heading(title);
    assert.equal(await page.locator("#saved").textContent(), "");
    return claim;
  };
  const missing = "Your receipt is missing from the count";
  const firstClaim = await disputed(2, missing);
  await click("Check another receipt");
  await heading("Check a receipt");
  const conflict = await disputed(0, "Your receipt conflicts with the count");
  const keep = async (claim: string[]) => {
    const [file] = await Promise.all([page.waitForEvent("download"), click("Save receipt")]);
    await page.locator("#saved").getByText(`Saved as ${file.suggestedFilename()}.`).waitFor();
    assert.equal(await buttons("Save again"), 1);
    assert.deepEqual(read(await file.path()), claim);
    await checkPage(page, "saved disputed receipt");
  };
  await keep(conflict);
  await page.goBack();
  await heading("Check a receipt");
  await page.goBack();
  await heading(missing);
  await keep(firstClaim);

  // The page still has the election it opened before the close. Start a new ballot but
  // leave it at review, going straight back to the earlier result.
  const resultAt = await position();
  await click("Vote");
  await heading(opened);
  await click("Continue");
  await unlock();
  await click("Mark a new ballot");
  await page.getByLabel("Alex Taylor").check();
  await page.getByLabel("No", { exact: true }).check();
  await click("Review ballot");
  await heading("Step 4 of 5 Review your choices");
  assert.equal(await guardsUnload(), true);
  const steps = (await position()) - resultAt;
  assert(steps > 0);
  await page.evaluate((delta) => history.go(-delta), steps);
  await asked("Leave your ballot?");
  await answer("Leave and clear my choices");
  await heading(missing);
  assert.equal(await guardsUnload(), false);
  // Wait for the attempted traversal to arrive before checking that it is undone.
  await page.evaluate(
    (delta) =>
      new Promise<void>((done) => {
        addEventListener("popstate", () => done(), { once: true });
        history.go(delta);
      }),
    steps,
  );
  await restored(resultAt);
  await heading(missing);
  assert.equal(await page.locator("dialog[open], #error").count(), 0);

  // In another language the totals name the blank choice in that language as well.
  const counted = await translated.newPage();
  watch(counted);
  await counted.goto(origin);
  await counted.locator("#verify").click();
  await counted.fill("#pin", pin);
  await counted.locator("#check").click();
  await counted.locator("table.totals").nth(1).waitFor();
  const lastRows = counted.locator("table.totals tbody tr:last-child th");
  assert.deepEqual(await lastRows.allInnerTexts(), [blank, blank]);
  await translated.close();

  // After the close a voter who lost the receipt gets it again with the voting key.
  await early.goto("about:blank");
  await early.goto(origin + "/#pin=" + pin);
  await heading("Voting has closed", early);
  await click("Get my receipt again", early);
  await unlock(early, "Get my receipt");
  await heading("Ballot received", early);
  assert.equal(await buttons("Mark a new ballot", early), 0);
  assert.equal(await buttons("Save receipt", early), 1);
  await checkPage(early, "receipt fetched again");
  await timed.close();

  const external: string[] = [];
  page.on("request", (req) => {
    if (/^https?:/.test(req.url())) external.push(req.url());
  });
  // offline.html is the voter page without integrity values, which a browser cannot check from disk.
  await page.goto(pathToFileURL(process.cwd() + "/build/web/remote/offline.html").href);
  await heading("Check a receipt");
  // Opened from disk there is no service to ask, so the saved record is a field of its own.
  assert.equal(await page.locator("#record").isVisible(), true);
  await checkPage(page, "check form opened from disk");
  await shot("check-offline");
  await page.fill("#pin", pin);
  await page.setInputFiles("#receipt", tmp + "/ticket.json");
  await page.setInputFiles("#record", tmp + "/result");
  // The actual file stream can stall even after a worker has requested
  // bytes. Observe cancellation at both boundaries, then retry the same files.
  await page.evaluate(() => {
    const file = document.querySelector<HTMLInputElement>("#record")?.files?.[0];
    if (!file) throw Error("missing synthetic record");
    Object.defineProperty(file, "stream", {
      configurable: true,
      value() {
        Reflect.deleteProperty(file, "stream");
        return new ReadableStream<Uint8Array>(
          {
            pull() {
              document.body.dataset["recordRead"] = "waiting";
              return new Promise<void>(() => {});
            },
            cancel() {
              document.body.dataset["recordRead"] = "cancelled";
            },
          },
          { highWaterMark: 0 },
        );
      },
    });
    const original = globalThis.Worker;
    globalThis.Worker = class extends original {
      override terminate(): void {
        document.body.dataset["recountTerminated"] = "yes";
        globalThis.Worker = original;
        super.terminate();
      }
    };
  });
  const beforeStop = workers;
  const startedWorker = wasm ? page.waitForEvent("worker") : undefined;
  await page.locator("#check").click();
  await page.waitForFunction(() => document.body.dataset["recordRead"] === "waiting");
  await startedWorker;
  await page.getByTestId("result.cancel").click();
  await page.waitForFunction(() => document.body.dataset["recordRead"] === "cancelled");
  await page.locator("#check:enabled").waitFor();
  assert.equal(workers - beforeStop, wasm ? 1 : 0);
  if (wasm) await page.waitForFunction(() => document.body.dataset["recountTerminated"] === "yes");
  assert.equal(await page.locator("#error, table.totals").count(), 0);
  assert.equal(await page.locator("#progress").textContent(), "");
  const beforeOfflineCheck = workers;
  await click("Check result");
  await heading("A later ballot replaced this one");
  assert.equal(workers - beforeOfflineCheck, wasm ? 1 : 0, "offline recount worker count");
  await checkPage(page, "superseded receipt");
  assert(await fits(page));
  await shot("superseded");
  await click("Set up a key");
  await heading("Set up a voting key");
  await page.fill("#newpass", "too short");
  await page.fill("#repeat", "a different phrase");
  await click("Create key");
  await page.locator("#problems").getByText("There are 2 problems").waitFor();
  await page.locator("#newpass-error").getByText("Use at least 12 characters").waitFor();
  await page.fill("#newpass", "a synthetic phrase");
  await click("Create key");
  await page.locator("#repeat-error").getByText("The passphrases differ.").waitFor();
  assert.equal(await focusedId(), "repeat");
  await checkPage(page, "key setup");
  await shot("enroll");
  await page.fill("#repeat", "a synthetic phrase");
  await page.locator("#repeat").press("Enter");
  await heading("Save both files");
  // The new key exists only on this page, so leaving before both files are saved asks first.
  assert.equal(await guardsUnload(), true);
  await click("Vote");
  await asked("Have you saved both files?");
  await answer("Stay and save them");
  await heading("Save both files");
  const downloadJSON = async (label: string, name: string): Promise<unknown> => {
    const [artifact] = await Promise.all([page.waitForEvent("download"), click(label)]);
    assert.equal(artifact.suggestedFilename(), name);
    return parse(readFileSync(await artifact.path(), "utf8"));
  };
  const backup = credentialFileOf(
    await downloadJSON("Save encrypted key", "safevote-voting-key.json"),
  );
  await text("Saved as safevote-voting-key.json.");
  assert.equal(await guardsUnload(), true);
  const share = textOf(await downloadJSON("Save public key", "safevote-public-key.json"));
  assert.equal(await guardsUnload(), false);
  await shot("backup");
  assert.equal(backup[0], "sv-key-1");
  assert.equal(backup[1], share);
  assert.match(share, /^[0-9a-f]{512}$/);
  assert.deepEqual(failures, []);
  assert.deepEqual(external, [], "offline verifier must never fetch a network resource");
  console.log(
    "Voter flow passed including the link and code ways in, the voting window, field errors, history, sending, archive delay, retry, replacement, recount, offline receipt and key backup.",
  );
} finally {
  await browser?.close();
  srv?.server.close();
  rmSync(tmp, { recursive: true, force: true });
}
