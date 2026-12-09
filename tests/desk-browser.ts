/* Run with playwright-core and a Chromium-family executable supplied by the host,
   or with SV_ENGINE=webkit for Playwright’s own WebKit build. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { JSHandle, Locator, Page } from "playwright-core";
import { checkPage } from "./accessibility.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { at, itemsOf, parse } from "./helpers.ts";

// `make accessibility-test` does not run this journey, so its screens are audited here every time.
process.env["SV_A11Y"] = "1";

const root = path.resolve(import.meta.dirname, "..");
// Chromium’s screens are the reference. Another engine’s go in its own folder.
const engine = chosenEngine();
const previews = path.join(root, "build/previews", ...(engine === "chromium" ? [] : [engine]));
const index = pathToFileURL(path.join(root, "build/web/ui/web/index.html")).href;
const example = (name: string): string => path.join(root, "examples/remote-v1", name);
const readJSON = (file: string): unknown => parse(fs.readFileSync(file, "utf8"));
const jsonFile = (
  name: string,
  value: unknown,
): { name: string; mimeType: string; buffer: Buffer } => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)),
});

const desktop = { width: 1280, height: 840 },
  phone = { width: 390, height: 844 };
const markScreen = "Step 1 of 3 · Mark your ballot Reading Room Association",
  reviewScreen = "Step 2 of 3 · Review Review your choice",
  receivedScreen = "Step 3 of 3 · Receipt Ballot received";
// Words for how the desk is built. A person reads none of them.
const jargon =
  /fingerprint|verifier|binary|evidence|log position|positions start|preparation|closing history|hexadecimal|\bMiB\b|\bLean\b/i;

const button = (page: Page, name: string): Locator =>
  page.getByRole("button", { name, exact: true });
const click = (page: Page, name: string): Promise<void> => button(page, name).click();
const heading = (page: Page, name: string): Locator =>
  page.getByRole("heading", { name, exact: true });
const sees = (page: Page, text: string): Promise<void> =>
  page.getByText(text, { exact: true }).waitFor();
const count = (page: Page, selector: string): Promise<number> => page.locator(selector).count();
const tabs = (page: Page): Locator =>
  page.getByRole("navigation", { name: "Practice desk" }).getByRole("button");
const tab = (page: Page, name: string): Locator =>
  page.getByRole("navigation", { name: "Practice desk" }).getByRole("button", { name });
const details = (page: Page): Locator =>
  page.getByRole("complementary", { name: "Election details" });
const historyLength = (page: Page): Promise<number> => page.evaluate(() => history.length);

/** Waits for the page to reach a state and names the behaviour when it does not. */
async function settles(page: Page, what: string, reached: () => boolean): Promise<void> {
  await page.waitForFunction(reached).catch(() => assert.fail(what));
}
async function focusOn(page: Page, id: string, what: string): Promise<void> {
  await page
    .waitForFunction((wanted) => document.activeElement?.id === wanted, id)
    .catch(() => assert.fail(what + ": focus is not on #" + id));
}
/** A new screen: its one heading names it, step label included, and takes focus at the top. */
async function arrives(page: Page, name: string): Promise<void> {
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  await focusOn(page, "heading", "arriving at “" + name + "”");
  assert.equal(await page.evaluate(() => scrollY), 0, name + " opens at the top");
}
/** A check that ends on the same screen: focus goes to what it found. */
async function finds(page: Page, name: string): Promise<void> {
  await heading(page, name).waitFor();
  await focusOn(page, "outcome-title", "the outcome “" + name + "”");
}

// The audit reads the stylesheet and a screenshot adds a style, each in a way the
// desk’s own policy refuses. The browser reports the refusal. It is the tool’s, so
// it is not held against the desk.
let probing = false;
/** Accessibility rules, reflow down to 320 px, target sizes, control names and plain words. */
async function audit(page: Page, screen: string): Promise<void> {
  // A colour that is still changing after a click is not the one a person ends up reading.
  await page.evaluate(async () => {
    const changing = document.getAnimations().filter((a) => a instanceof CSSTransition);
    await Promise.allSettled(changing.map((a) => a.finished));
  });
  probing = true;
  try {
    await checkPage(page, screen);
  } finally {
    probing = false;
  }
  const found = await page.evaluate(() => {
    const targets = [
      ...document.querySelectorAll<HTMLElement>(
        "button, summary, textarea, a[href], label.file-button, [data-slot=choice]",
      ),
    ].filter((el) => el.getClientRects().length > 0);
    return {
      small: targets.flatMap((el) => {
        const box = el.getBoundingClientRect();
        if (box.width >= 44 && box.height >= 44) return [];
        const name = el.innerText.trim().slice(0, 40) || el.tagName;
        return [`${name} ${Math.round(box.width)}x${Math.round(box.height)}`];
      }),
      // A control named by an attribute can disagree with the label a person sees.
      renamed: [...document.querySelectorAll("button, summary, a, input, textarea, label")]
        .filter((el) => el.hasAttribute("aria-label") || el.hasAttribute("title"))
        .map((el) => el.outerHTML.slice(0, 80)),
      words: document.body.innerText,
    };
  });
  assert.deepEqual(found.small, [], screen + ": targets under 44 px");
  assert.deepEqual(found.renamed, [], screen + ": a control’s name is not its visible label");
  assert.equal(jargon.exec(found.words)?.[0], undefined, screen + ": implementation words");
  const size = page.viewportSize();
  assert(size);
  await page.setViewportSize({ width: 320, height: size.height });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    screen + " reflows at 320 px",
  );
  await page.setViewportSize(size);
}

type Seen = { painted: string[]; started: [call: string, painted: string][] };
/**
 * Records what the progress line shows in each painted frame, and what a person
 * could see when each long call began. A message set without yielding a frame
 * is never recorded as painted.
 */
function observe(page: Page): Promise<JSHandle<Seen>> {
  return page.evaluateHandle((): Seen => {
    const painted: string[] = [],
      started: [string, string][] = [];
    const live = document.getElementById("live");
    const frame = (): void => {
      const text = live?.textContent ?? "";
      if (text !== (painted.at(-1) ?? "")) painted.push(text);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const begin = (call: string): void => {
      started.push([call, painted.at(-1) ?? ""]);
    };
    const desk = SafeVoteDesk;
    const evaluate = desk.evaluate,
      update = desk.updateReceipt,
      create = desk.Practice.create;
    desk.evaluate = (request) => {
      begin(request[1]);
      return evaluate(request);
    };
    desk.updateReceipt = (receipt, history) => {
      begin("add-record");
      return update(receipt, history);
    };
    desk.Practice.create = async () => {
      begin("create");
      const session = await create();
      const prepare = session.prepare.bind(session),
        challenge = session.challenge.bind(session),
        cast = session.cast.bind(session),
        close = session.close.bind(session);
      session.prepare = (option) => {
        begin("prepare");
        return prepare(option);
      };
      session.challenge = () => {
        begin("challenge");
        return challenge();
      };
      session.cast = () => {
        begin("cast");
        return cast();
      };
      session.close = () => {
        begin("close");
        return close();
      };
      return session;
    };
    return { painted, started };
  });
}
/** The long calls since the last look, each with the progress text that was on screen when it began. */
const started = (seen: JSHandle<Seen>): Promise<[string, string][]> =>
  seen.evaluate((record) => record.started.splice(0));

/** Whether the page would ask before it is reloaded or closed. */
const guards = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const unload = new Event("beforeunload", { cancelable: true });
    dispatchEvent(unload);
    return unload.defaultPrevented;
  });

/** Saves with the keyboard: Safari gives a button no focus when it is clicked. */
async function download(page: Page, name: string, expectedName: string): Promise<string> {
  const next = page.waitForEvent("download");
  await button(page, name).focus();
  await page.keyboard.press("Enter");
  const file = await next;
  assert.equal(file.suggestedFilename(), expectedName);
  return file.path();
}
async function preview(page: Page, name: string, size: typeof desktop): Promise<void> {
  const before = page.viewportSize();
  assert(before);
  await page.setViewportSize(size);
  await page.evaluate(() => document.fonts.ready);
  // The audit before this resized the page. A capture in the same frame as a resize
  // can show the old surface tiled, so the page draws two frames first.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  probing = true;
  try {
    await page.screenshot({ path: path.join(previews, name), animations: "disabled" });
  } finally {
    probing = false;
  }
  await page.setViewportSize(before);
}

/** The frame around every screen, the tabs, and what Back, Forward and reload do. */
async function chrome(page: Page): Promise<void> {
  await page.goto(index);
  await page.getByRole("heading", { level: 1, name: markScreen, exact: true }).waitFor();
  assert.equal(await page.title(), "Reading Room Association · SafeVote practice desk");
  const banner = page.getByRole("banner");
  await banner.getByText("SafeVote", { exact: true }).waitFor();
  await banner.getByText("Practice only", { exact: true }).waitFor();
  // The Android host paints the band behind the system bars. It continues the masthead.
  const band = /setBackgroundColor\(Color\.rgb\((\d+), (\d+), (\d+)\)\)/.exec(
    fs.readFileSync(
      path.join(root, "ui/kotlin/src/main/java/org/safevote/desk/VotingDesk.kt"),
      "utf8",
    ),
  );
  assert(band, "the Android host names the colour of its frame");
  assert.equal(
    `rgb(${band.slice(1).join(", ")})`,
    await banner.evaluate((node) => getComputedStyle(node).backgroundColor),
    "the Android host frames the page in the masthead’s colour",
  );
  assert.deepEqual(await tabs(page).allTextContents(), ["Ballot", "Receipt", "Result"]);
  assert.equal(await tab(page, "Ballot").getAttribute("aria-current"), "page");
  await details(page).getByText("Practice election on this device").waitFor();
  await details(page).getByText("On this device. Nothing is sent.").waitFor();
  assert.equal(
    await count(page, "#election-code"),
    0,
    "no election exists before the first ballot",
  );
  await preview(page, "web-ballot.png", desktop);
  await audit(page, "the first screen");

  // The skip link moves focus without adding a step to the browser’s history.
  const entries = await historyLength(page);
  // Safari reaches links with Option and Tab unless a person has changed its setting.
  await page.keyboard.press(engine === "webkit" ? "Alt+Tab" : "Tab");
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent),
    "Skip to main content",
  );
  await page.keyboard.press("Enter");
  await focusOn(page, "view", "the skip link");
  assert.equal(await historyLength(page), entries);

  // Each tab is a step in the browser’s history, named in the address.
  await tab(page, "Receipt").click();
  await arrives(page, "Check a receipt");
  assert.equal(await tab(page, "Receipt").getAttribute("aria-current"), "page");
  assert.equal(await tab(page, "Ballot").getAttribute("aria-current"), null);
  assert.equal(await page.title(), "Check a receipt · SafeVote practice desk");
  assert.equal(new URL(page.url()).hash, "#receipt");
  assert.equal(await historyLength(page), entries + 1);
  await tab(page, "Receipt").click();
  assert.equal(await historyLength(page), entries + 1, "the open tab adds no history step");
  await audit(page, "an empty receipt screen");
  await tab(page, "Result").click();
  await arrives(page, "Check the result");
  await sees(page, "To see a result of your own, cast a practice ballot first.");
  await audit(page, "an empty result screen");
  await page.goBack();
  await arrives(page, "Check a receipt");
  assert.equal(await tab(page, "Receipt").getAttribute("aria-current"), "page");
  await page.goBack();
  await arrives(page, markScreen);
  await page.goForward();
  await arrives(page, "Check a receipt");
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Check a receipt", exact: true }).waitFor();
  assert.equal(await tab(page, "Receipt").getAttribute("aria-current"), "page");
}

type Saved = { receipt: string; record: string; code: string };
/** One practice election from the first mark to the count, on a phone. */
async function practise(page: Page, errors: string[]): Promise<Saved> {
  await page.setViewportSize(phone);
  await page.goto(index);
  await page.getByRole("heading", { level: 1, name: markScreen, exact: true }).waitFor();
  const seen = await observe(page);
  const no = page.getByRole("radio", { name: "No", exact: true }),
    yes = page.getByRole("radio", { name: "Yes", exact: true });
  const group = page.getByRole("radiogroup", { name: "Open the reading room on Sundays?" });

  // The button is always enabled. Without a choice it says what is missing, beside the question.
  assert(await button(page, "Review ballot").isEnabled());
  assert.equal(await guards(page), false, "nothing to lose before a choice is made");
  await click(page, "Review ballot");
  const missing = page.locator("#choice #choice-error");
  await missing.waitFor();
  assert.equal((await missing.innerText()).trim(), "Choose one option to continue.");
  assert.equal(await missing.getAttribute("role"), "alert");
  assert.equal(await group.getAttribute("aria-invalid"), "true");
  assert.equal(await group.getAttribute("aria-describedby"), "choice-error");
  await settles(
    page,
    "focus goes to the first option of the unanswered question",
    () =>
      document.activeElement instanceof HTMLInputElement && document.activeElement.value === "yes",
  );
  assert.deepEqual(await started(seen), [], "no work starts without a choice");
  assert.equal(await count(page, "#election-code"), 0);
  await audit(page, "a ballot without a choice");
  await no.check();
  assert.equal(await count(page, "#choice-error"), 0);
  assert.equal(await group.getAttribute("aria-invalid"), null);
  assert.equal(await guards(page), true, "a marked ballot is not lost without a question");

  // Each long step says what it is doing before it starts, and how far along it is.
  await click(page, "Review ballot");
  await arrives(page, reviewScreen);
  assert.deepEqual(await started(seen), [
    ["create", "Step 1 of 2. Setting up a practice election on this device…"],
    ["prepare", "Step 2 of 2. Sealing your choice on this device…"],
  ]);
  await sees(page, "Your ballot is still a draft on this device. Cast it to record your choice.");
  assert.equal(await button(page, "Cast ballot").count(), 1);
  assert.equal(await page.title(), "Review your choice · SafeVote practice desk");
  await audit(page, "the review");

  // Back returns to the marks and keeps them. Forward cannot bring a discarded draft back.
  await page.goBack();
  await arrives(page, markScreen);
  assert(await no.isChecked(), "Back keeps the choice");
  await page.goForward();
  await settles(page, "a review without its draft becomes the marking step", () => {
    const entry: unknown = history.state;
    return typeof entry === "object" && entry !== null && "review" in entry && !entry.review;
  });
  await page.getByRole("heading", { level: 1, name: markScreen, exact: true }).waitFor();
  await click(page, "Review ballot");
  await arrives(page, reviewScreen);
  assert.deepEqual(await started(seen), [["prepare", "Sealing your choice on this device…"]]);
  await click(page, "Edit");
  await arrives(page, markScreen);
  assert(await no.isChecked(), "Edit keeps the choice");
  await settles(page, "Edit steps back to the marking step in the browser’s history", () => {
    const entry: unknown = history.state;
    return typeof entry === "object" && entry !== null && "review" in entry && !entry.review;
  });

  // The draft check ends on the marking step and says what it found.
  await click(page, "Review ballot");
  await arrives(page, reviewScreen);
  await page.getByText("How can I check the encryption?", { exact: true }).click();
  await audit(page, "the review with the draft check open");
  await click(page, "Check and discard draft");
  await arrives(page, markScreen);
  await heading(page, "The draft matched your choice").waitFor();
  assert.equal(
    (await page.locator("#announce").innerText()).trim(),
    "The draft matched your choice and was discarded. Review again to prepare a fresh ballot.",
  );
  assert(await no.isChecked());
  assert.deepEqual((await started(seen)).at(-1), ["challenge", "Checking your draft…"]);
  await audit(page, "a draft that matched");

  // Casting: the third step is the receipt, with a ballot number that starts at one.
  await click(page, "Review ballot");
  await arrives(page, reviewScreen);
  await click(page, "Cast ballot");
  await arrives(page, receivedScreen);
  assert.deepEqual(await started(seen), [
    ["prepare", "Sealing your choice on this device…"],
    ["cast", "Step 1 of 2. Recording your ballot…"],
    ["remote-receipt", "Step 2 of 2. Checking your receipt…"],
  ]);
  assert.equal(await tab(page, "Receipt").getAttribute("aria-current"), "page");
  await heading(page, "Your ballot is in the record").waitFor();
  await sees(page, "Ballot number 1 in the record.");
  await details(page).getByText("Your practice election on this device").waitFor();
  const code = (await page.locator("#election-code").innerText()).replace(/\s/g, "");
  assert.match(code, /^[0-9a-f]{64}$/);
  await audit(page, "a received ballot");
  await preview(page, "web-receipt.png", desktop);

  // A receipt is hard to lose: the page says it is unsaved, asks before leaving, and confirms the save.
  const unsaved = page.getByText(
    "This receipt stays here only until you close or reload this page. Save it to keep it.",
  );
  await unsaved.waitFor();
  assert.equal(await guards(page), true, "an unsaved receipt is not lost without a question");
  const receipt = await download(page, "Save receipt", "safevote-receipt.json");
  await sees(page, "Your browser is saving safevote-receipt.json. Look for it in your downloads.");
  assert.equal(await button(page, "Save receipt").count(), 0);
  await settles(
    page,
    "focus stays on the save button",
    () => document.activeElement?.textContent === "Save receipt again",
  );
  assert.equal(await unsaved.count(), 0);
  assert.equal(await guards(page), false, "a saved receipt needs no question");

  // The election code is needed to check the saved file later.
  const copied = await page.evaluateHandle(() => {
    const texts: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string): Promise<void> => {
          texts.push(text);
          return Promise.resolve();
        },
      },
    });
    return texts;
  });
  await click(page, "Copy election code");
  await sees(page, "Election code copied.");
  assert.deepEqual(await copied.jsonValue(), [code]);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (): Promise<void> => Promise.reject(new Error("denied")) },
    });
  });
  await click(page, "Copy election code");
  await sees(
    page,
    "This device did not allow copying. The code is shown under Election details. Select it there and copy it.",
  );
  assert.equal(await page.evaluate(() => String(getSelection()).replace(/\s/g, "")), code);
  await audit(page, "a saved receipt");

  // Back from the receipt is the marking step, never a spent review.
  await page.goBack();
  await arrives(page, markScreen);
  await sees(
    page,
    "You have already cast a ballot in this practice election. Casting another replaces it.",
  );
  await page.goForward();
  await arrives(page, "Check a receipt");
  await heading(page, "Your ballot is in the record").waitFor();

  // A second ballot is named for what it does.
  await tab(page, "Ballot").click();
  await arrives(page, markScreen);
  await yes.check();
  await click(page, "Review ballot");
  await arrives(page, reviewScreen);
  await sees(
    page,
    "Casting this ballot replaces your earlier ballot. Only the latest accepted ballot counts.",
  );
  assert.equal(await button(page, "Cast ballot").count(), 0);
  await audit(page, "the review of a replacement");
  // A check the device cannot finish is said as the device’s problem. The recorded ballot is kept.
  await page.evaluate(() => {
    const evaluate = SafeVoteDesk.evaluate;
    SafeVoteDesk.evaluate = () => {
      SafeVoteDesk.evaluate = evaluate;
      return Promise.reject(new Error("verification-unavailable"));
    };
  });
  await click(page, "Cast replacement");
  await page
    .getByRole("heading", { level: 1, name: "Check your receipt again", exact: true })
    .waitFor();
  await heading(page, "This device could not finish the step").waitFor();
  await focusOn(page, "problem-title", "a check the device could not finish");
  assert.match(errors.splice(0).join("\n"), /verification-unavailable/, "the cause is logged");
  await audit(page, "a receipt check that did not finish");
  await click(page, "Check my receipt");
  await arrives(page, receivedScreen);
  await sees(page, "Ballot number 2 in the record.");
  assert.equal(await guards(page), true, "the new receipt is unsaved");

  // Closing and counting.
  await click(page, "Go to the result");
  await arrives(page, "Check the result");
  await heading(page, "Close this practice election").waitFor();
  await audit(page, "the result before the close");
  await started(seen);
  await click(page, "Close and count");
  await finds(page, "The totals checked out");
  assert.deepEqual(await started(seen), [
    ["close", "Step 1 of 2. Closing the practice election and counting…"],
    ["remote-result", "Step 2 of 2. Checking the result…"],
  ]);
  const totals = page.getByRole("table", { name: "Open the reading room on Sundays?" });
  assert.deepEqual(await totals.getByRole("columnheader").allTextContents(), ["Choice", "Votes"]);
  assert.deepEqual(await totals.getByRole("rowheader").allTextContents(), ["Yes", "No"]);
  assert.deepEqual(await totals.getByRole("cell").allTextContents(), ["1", "0"]);
  await sees(page, "1 ballot counted.");
  await sees(page, "The witnesses signed that only each voter’s latest ballot is in these totals.");
  await sees(page, "In this practice election, your device played every witness.");
  await page.getByText("What was checked?", { exact: true }).click();
  await audit(page, "a practice result");
  await preview(page, "web-result.png", desktop);
  const record = await download(page, "Save election record", "safevote-closing-history.json");
  await sees(
    page,
    "Your browser is saving safevote-closing-history.json. Look for it in your downloads.",
  );
  assert.equal(await button(page, "Save election record again").count(), 1);
  assert.deepEqual(await started(seen), [["remote-prefix", "Preparing the election record…"]]);

  // The receipt against the final record: a new screen, so the finding is also announced.
  await click(page, "Check my receipt against the final record");
  await arrives(page, "Check a receipt");
  await heading(page, "Your ballot is in the final record").waitFor();
  assert.equal(
    (await page.locator("#announce").innerText()).trim(),
    "Your ballot is in the final record",
  );
  await sees(page, "Ballot number 2 in the record.");
  await audit(page, "a receipt in the final record");
  await preview(page, "web-phone-receipt.png", phone);

  // An ended election is a screen of its own, and starting over asks first, in the page.
  await tab(page, "Ballot").click();
  await arrives(page, "This practice election has ended");
  assert.equal(await count(page, "[role=alert]"), 0, "an ended election is not an error");
  await audit(page, "an ended practice election");
  await click(page, "Start a new practice election");
  await heading(page, "Start a new practice election?").waitFor();
  await focusOn(page, "restart-title", "the question before starting over");
  await sees(
    page,
    "You have not saved your receipt. It cannot be shown again after you start over.",
  );
  await audit(page, "the question before starting over");
  await click(page, "Keep this election");
  await focusOn(page, "heading", "keeping the election");
  assert.equal(await count(page, "#restart-title"), 0);
  await click(page, "Start a new practice election");
  await click(page, "Start over");
  await arrives(page, markScreen);
  assert.equal(await count(page, "#election-code"), 0);
  assert.equal(await count(page, "input[type=radio]:checked"), 0);
  assert.equal(await guards(page), false, "nothing is left to lose after starting over");
  await sees(page, "Practice election on this device");
  return { receipt, record, code };
}

/** Saved files after the page was reloaded: what is wrong with a file is said in its own words. */
async function files(page: Page, saved: Saved): Promise<void> {
  await tab(page, "Receipt").click();
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Check a receipt", exact: true }).waitFor();
  const seen = await observe(page);
  const receiptFile = page.getByLabel("Choose a receipt file", { exact: true });
  const fileProblem = page.locator("#receipt-file-error");
  const codeField = page.getByLabel("Election code", { exact: true });
  const codeProblem = page.locator("#expected-pin-error");
  assert(
    await receiptFile.evaluate((el) => el instanceof HTMLInputElement && el.type === "file"),
    "the visible label names the file control",
  );
  assert.equal(await count(page, "#election-code"), 0, "an empty screen names no election");

  // A file from an election this device has not seen needs the code from the notice.
  await receiptFile.setInputFiles(saved.receipt);
  await heading(page, "Enter the election code").waitFor();
  await focusOn(page, "expected-pin", "asking for the election code");
  assert.equal(await codeField.inputValue(), "", "the file never supplies its own code");
  await details(page).getByText("Not confirmed yet").waitFor();
  assert.equal(await count(page, "#election-code"), 0);
  assert.equal(await count(page, "#outcome-title"), 0);
  await audit(page, "the election code question");
  await click(page, "Check this file");
  await codeProblem.waitFor();
  assert.equal(await codeProblem.getAttribute("role"), "alert");
  assert.deepEqual((await codeProblem.innerText()).split("\n"), [
    "Check the election code",
    "Enter the full 64-character election code from your notice.",
  ]);
  assert.equal(await codeField.getAttribute("aria-invalid"), "true");
  assert.match((await codeField.getAttribute("aria-describedby")) ?? "", /\bexpected-pin-error\b/);
  await focusOn(page, "expected-pin", "an incomplete election code");
  await sees(page, "0 of 64 characters entered");
  await codeField.fill("00".repeat(32));
  await sees(page, "64 of 64 characters entered");
  await codeField.press("Enter");
  await page.getByText("This code does not match the file.").waitFor();
  assert.equal((await codeProblem.innerText()).split("\n")[0], "Check the election code");
  assert.equal(await count(page, "#outcome-title"), 0);
  await audit(page, "an election code that does not match");
  // People copy a code in groups, in capitals, with dashes.
  await codeField.fill((saved.code.toUpperCase().match(/.{4}/g) ?? []).join(" - "));
  await sees(page, "64 of 64 characters entered");
  await started(seen);
  await click(page, "Check this file");
  await finds(page, "Your ballot is in the record");
  assert.deepEqual(await started(seen), [["remote-receipt", "Checking the file on this device…"]]);
  await sees(page, "Ballot number 1 in the record.");
  await details(page).getByText("Election from your file").waitFor();
  assert.equal((await page.locator("#election-code").innerText()).replace(/\s/g, ""), saved.code);
  assert.equal(await count(page, "#expected-pin"), 0);

  // The election record: a wrong file is said beside the button, a failed check under the heading.
  const recordFile = page.getByLabel("Add the election record", { exact: true });
  const recordProblem = page.locator("#record-file-error");
  await recordFile.setInputFiles(example("remote-result.json"));
  await recordProblem.waitFor();
  assert.deepEqual((await recordProblem.innerText()).split("\n"), [
    "We can’t use this file",
    "This is not an election record. Choose the election record saved after the count.",
  ]);
  assert.equal(await recordFile.getAttribute("aria-invalid"), "true");
  assert.equal(await recordFile.getAttribute("aria-describedby"), "record-file-error");
  await focusOn(page, "record-file", "a file that is not an election record");
  await heading(page, "Your ballot is in the record").waitFor();
  await audit(page, "a file that is not an election record");
  await recordFile.setInputFiles(example("remote-prefix.json"));
  await page
    .getByText("This election record belongs to a different election than the receipt.")
    .waitFor();
  assert.equal((await recordProblem.innerText()).split("\n")[0], "We can’t use this file");
  const changedRecord = readJSON(saved.record);
  itemsOf(at(changedRecord, 3, 2)).reverse();
  await started(seen);
  await recordFile.setInputFiles(jsonFile("changed-record.json", changedRecord));
  const problem = page.getByRole("alert").filter({ has: page.locator("#problem-title") });
  await heading(page, "The check found a problem").waitFor();
  await focusOn(page, "problem-title", "a record that fails its check");
  assert.deepEqual(
    (await problem.innerText()).split("\n").filter((line) => line.trim()),
    [
      "The check found a problem",
      "The election record does not match what the witnesses signed.",
      "Keep the original files. Contact the election organizer to report this problem.",
    ],
  );
  assert.deepEqual(await started(seen), [
    ["add-record", "Checking your receipt against the election record…"],
  ]);
  assert.equal(await count(page, "#record-file-error"), 0);
  assert.equal(await heading(page, "Your ballot is in the final record").count(), 0);
  await heading(page, "Your ballot is in the record").waitFor();
  await audit(page, "an election record that fails its check");
  await recordFile.setInputFiles(saved.record);
  await finds(page, "Your ballot is in the final record");
  assert.equal(await count(page, "#problem-title"), 0);
  await sees(page, "Ballot number 1 in the record.");
  const upgraded = readJSON(await download(page, "Save receipt", "safevote-receipt.json"));
  assert.deepEqual(at(upgraded, 3, 0), at(readJSON(saved.receipt), 3, 0));
  assert.equal(at(upgraded, 3, 0, 0), "0");
  assert.equal(at(upgraded, 3, 1, 0), "close");

  // Files that are not what the person thinks: each says what it is and where it belongs.
  const refused = async (file: Parameters<Locator["setInputFiles"]>[0], message: string) => {
    await receiptFile.setInputFiles(file);
    await fileProblem.filter({ hasText: message }).waitFor();
    assert.deepEqual((await fileProblem.innerText()).split("\n"), [
      "We can’t use this file",
      message,
    ]);
    assert.equal(await receiptFile.getAttribute("aria-describedby"), "receipt-file-error");
    await focusOn(page, "receipt-file", message);
    // What was on screen before the wrong file stays.
    await heading(page, "Your ballot is in the final record").waitFor();
    assert.equal(await count(page, "#problem-title"), 0);
  };
  await refused(
    example("remote-result.json"),
    "This is a result file. Open it on the Result screen.",
  );
  await audit(page, "a result opened as a receipt");
  await refused(
    saved.record,
    "This is an election record. Open your receipt first, then add the election record to it.",
  );
  await refused(
    jsonFile("voter-receipt.json", ["sv-receipt-1", "a", "b", "c", "d"]),
    "This receipt comes from the SafeVote voting site. Open that site and choose Check a receipt.",
  );
  await refused(
    jsonFile("notes.json", "not a ballot"),
    "This is not a SafeVote receipt. Choose the receipt file you saved after voting.",
  );
  await refused(
    jsonFile("large.json", "0".repeat(1048577)),
    "That file is too big to be a SafeVote file.",
  );

  // The bundled example needs no code. A changed receipt fails its check and shows no finding.
  await receiptFile.setInputFiles(example("remote-receipt.json"));
  await finds(page, "Your ballot is in the final record");
  await details(page).getByText("Example election").waitFor();
  assert.equal(await count(page, "#receipt-file-error"), 0);
  const changedReceipt = readJSON(example("remote-receipt.json"));
  itemsOf(at(changedReceipt, 3, 0))[2] = "00".repeat(256);
  await receiptFile.setInputFiles(jsonFile("changed-receipt.json", changedReceipt));
  await heading(page, "The check found a problem").waitFor();
  await focusOn(page, "problem-title", "a receipt that fails its check");
  await sees(page, "The signature on this receipt is not valid for this election.");
  await sees(
    page,
    "Keep the original files. Contact the election organizer to report this problem.",
  );
  assert.equal(await count(page, "#outcome-title"), 0, "a failed check shows no finding");
  assert.equal(await count(page, "#election-code"), 0);
  await audit(page, "a receipt that fails its check");
  await started(seen);
  await click(page, "Try the example receipt");
  await finds(page, "Your ballot is in the final record");
  assert.deepEqual(await started(seen), [
    ["remote-receipt", "Checking the example on this device…"],
  ]);
  assert.equal(await count(page, "#problem-title"), 0);

  // Inside a native host the host saves the file, and the page says what the device will ask.
  const handed = await page.evaluateHandle(() => {
    const texts: string[] = [];
    globalThis.SafeVoteAndroid = {
      available: () => false,
      submit: () => undefined,
      saveEvidence: (text) => {
        texts.push(text);
      },
    };
    return texts;
  });
  await click(page, "Save receipt");
  await sees(
    page,
    "Your device asks where to keep safevote-receipt.json. If you cancel, you can save it again.",
  );
  assert.equal(at(parse((await handed.jsonValue())[0] ?? ""), 1), "remote-receipt");
  await page.evaluate(() => {
    globalThis.SafeVoteAndroid = undefined;
  });

  // Results.
  await tab(page, "Result").click();
  await arrives(page, "Check the result");
  const resultFile = page.getByLabel("Choose a result file", { exact: true });
  const resultProblem = page.locator("#result-file-error");
  await resultFile.setInputFiles(saved.receipt);
  await page.getByText("This is a receipt file. Open it on the Receipt screen.").waitFor();
  assert.equal((await resultProblem.innerText()).split("\n")[0], "We can’t use this file");
  await resultFile.setInputFiles(jsonFile("notes.json", { note: "not a result" }));
  await page
    .getByText("This is not a SafeVote result. Choose the result file published after the count.")
    .waitFor();
  await resultFile.setInputFiles(example("remote-result.json"));
  await finds(page, "The totals checked out");
  const totals = page.getByRole("table", { name: "Open the reading room on Sundays?" });
  assert.deepEqual(await totals.getByRole("cell").allTextContents(), ["1", "1"]);
  await sees(page, "2 ballots counted.");
  assert.equal(
    await page.getByText("In this practice election, your device played every witness.").count(),
    0,
  );
  await details(page).getByText("Example election").waitFor();
  await audit(page, "the example result");
  const changedResult = readJSON(example("remote-result.json"));
  itemsOf(at(changedResult, 3, 1))[2] = "2";
  await resultFile.setInputFiles(jsonFile("changed-result.json", changedResult));
  await heading(page, "The check found a problem").waitFor();
  await focusOn(page, "problem-title", "a result that fails its check");
  assert.equal(await count(page, "table"), 0, "totals that fail their check are not shown");
  await audit(page, "a result that fails its check");
  await click(page, "Try the example result");
  await finds(page, "The totals checked out");
}

/** The browser’s own question before a marked ballot is lost. Chromium shows it to the test. */
async function leaving(page: Page): Promise<void> {
  page.setDefaultTimeout(15000);
  await page.goto(index);
  const yes = page.getByRole("radio", { name: "Yes", exact: true });
  await yes.check();
  const asked = page.waitForEvent("dialog");
  // The person stays, so this reload never completes. It ends when the page is closed.
  const reload = page.reload().catch(() => null);
  const question = await asked;
  assert.equal(question.type(), "beforeunload");
  await question.dismiss();
  assert(await yes.isChecked(), "staying keeps the marked ballot");
  await page.close();
  await reload;
}

async function main(): Promise<void> {
  fs.mkdirSync(previews, { recursive: true });
  const browser = await launchBrowser(process.env["BROWSER_BIN"]);
  try {
    const page = await browser.newPage({ viewport: desktop });
    page.setDefaultTimeout(15000);
    const errors: string[] = [],
      external: string[] = [],
      dialogs: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (message) => {
      if (message.type() === "error" && !probing) errors.push(message.text());
    });
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) external.push(r.url());
    });
    // The desk asks its questions in the page. A browser dialog can be suppressed in a host.
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });
    await chrome(page);
    const saved = await practise(page, errors);
    await files(page, saved);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    assert.deepEqual(dialogs, []);
    await page.close();
    if (engine === "chromium") await leaving(await browser.newPage({ viewport: phone }));
    console.log(
      "The desk’s screens, history, focus, progress, saved files, file problems and tamper states passed offline.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
