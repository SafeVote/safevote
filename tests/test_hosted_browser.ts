// Fresh, isolated browser profiles, virtual user-verifying CTAP2 authenticators,
// actual Better Auth server verification, and real encrypted ballot signing.
import assert from "node:assert/strict";
import { checkPage } from "./accessibility.ts";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Browser, Page } from "playwright-core";
import { isElectionSpec } from "../remote/control/roster.ts";
import { startOrganizer } from "../remote/organizer/server.ts";
import type { Organizer } from "../remote/organizer/server.ts";
import { serve } from "../remote/server.ts";
import type { Served } from "../remote/server.ts";
import { read } from "../remote/shared.ts";
import { launchChromium } from "./browser.ts";
import { credentialFileOf, fieldsOf, item, parse, textOf } from "./helpers.ts";
const root = mkdtempSync(join(tmpdir(), "sv-hosted-"));
let admin: Organizer | undefined,
  guarded: Organizer | undefined,
  vote: Served | undefined,
  browser: Browser | undefined;
const failures: string[] = [];
const shot = async (page: Page, name: string): Promise<void> => {
  const folder = process.env["SV_SCREENSHOTS"];
  if (folder) await page.screenshot({ path: join(folder, name + ".png"), fullPage: true });
};
const button = (page: Page, name: string): Promise<void> =>
  page.getByRole("button", { name, exact: true }).click();
const heading = (page: Page, name: string): Promise<void> =>
  page.getByRole("heading", { name, exact: true }).waitFor();
const fits = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// Posts JSON from inside the page, so the request carries that browser's session.
const probe = (
  client: Page,
  path: string,
  data: unknown,
): Promise<{ status: number; body: unknown }> =>
  client.evaluate(
    async ({ url, payload }) => {
      const result = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body: unknown = await result.json();
      return { status: result.status, body };
    },
    { url: path, payload: data },
  );
const local = (name: string): string => join(root, name);
const offline = (...args: string[]): string =>
  execFileSync(process.execPath, [join(process.cwd(), "remote/control/roster-cli.ts"), ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  });
async function device(prf = true): Promise<Page> {
  assert(browser);
  const context = await browser.newContext({
    viewport: { width: 1190, height: 850 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: prf,
    },
  });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => failures.push(e.message));
  return page;
}
// The page in use, for the catch block to describe when a step fails.
let current: Page | undefined;
try {
  admin = await startOrganizer(join(root, "organizer"), { port: 0 });
  browser = await launchChromium(process.env["CHROMIUM"]);
  const a = await device();
  current = a;
  await a.goto(admin.origin);
  await heading(a, "Run a vote people can check.");
  await inspect(a, "organizer sign-in");
  await shots(a, "sign-in");
  const tab = await a.context().newPage();
  await tab.goto(admin.origin);
  await heading(tab, "Run a vote people can check.");
  // A passkey prompt needs its page in front.
  await a.bringToFront();
  await button(a, "Create account with a passkey");
  await heading(a, "Your elections");
  // A second tab that still shows the welcome screen goes to the same account.
  await button(tab, "Create account with a passkey");
  await heading(tab, "Your elections");
  await tab.close();
  // Every screen change names the page and moves focus to its heading.
  await a.locator("h1:focus").waitFor();
  assert.equal(await a.title(), "SafeVote · Your elections");
  await shots(a, "elections-empty");
  await button(a, "Create election");
  await heading(a, "Create an election");
  // Each problem is written at its own field, names the question and is announced.
  await button(a, "Review election");
  await refused(a.getByLabel("Election name"), "Enter a name for the election.");
  await refused(a.getByLabel("Question or office"), "Enter the question or office for question 1.");
  await refused(
    a.getByLabel("Choices, one per line"),
    "Question 1 needs at least 2 choices, each on its own line.",
  );
  await announced(a, "Enter the question or office for question 1.");
  await a
    .locator(".problem", { hasText: "3 things need fixing. Each one is marked above." })
    .waitFor();
  assert.equal(
    await a.locator("input:focus").getAttribute("id"),
    await a.getByLabel("Election name").getAttribute("id"),
  );
  await inspect(a, "election editor problems");
  await shots(a, "editor-problems");
  // A field that is put right loses its mark at once, and the count follows.
  await a.getByLabel("Election name").fill("Maple Street library");
  assert.equal(await a.getByLabel("Election name").getAttribute("aria-invalid"), "false");
  await a
    .locator(".problem", { hasText: "2 things need fixing. Each one is marked above." })
    .waitFor();
  // What was read out is out of date now, so it is taken off the page.
  assert.equal(await a.getByRole("alert").innerText(), "");
  await a.getByLabel("Question or office").fill("Open on Sundays?");
  await a.locator(".problem", { hasText: "1 thing needs fixing. It is marked above." }).waitFor();
  await a.getByLabel("Choices, one per line").fill("Yes\nYes");
  assert.equal(await a.locator(".problem:visible, .field-error:visible").count(), 0);
  await button(a, "Review election");
  await refused(
    a.getByLabel("Choices, one per line"),
    "Question 1 lists “Yes” more than once. List each choice once.",
  );
  assert.equal(await a.getByLabel("Election name").getAttribute("aria-invalid"), "false");
  for (const blank of ["LEAVE BLANK", "(Leave-blank)", "Leaveblank"]) {
    await a.getByLabel("Choices, one per line").fill("Yes\n" + blank);
    await button(a, "Review election");
    await refused(
      a.getByLabel("Choices, one per line"),
      "Take “Leave blank” out of question 1. It is added to every question for you.",
    );
  }
  await a.getByLabel("Choices, one per line").fill("Yes\nNo");
  await shots(a, "create");
  await inspect(a, "election editor");
  await button(a, "Review election");
  await heading(a, "Check your election");
  await a.locator("h2:focus").waitFor();
  await shots(a, "editor-review");
  // A newer registrar may reserve a name that this browser does not know yet.
  await a.route(
    "**/manage/create",
    (route) => route.fulfill({ status: 400, json: { error: "blank-choice" } }),
    { times: 1 },
  );
  await button(a, "Create election");
  await heading(a, "Create an election");
  assert.equal(await a.getByLabel("Choices, one per line").inputValue(), "Yes\nNo");
  await announced(
    a,
    "One of your choices reads as “Leave blank”. Take it out. Every question already lets a voter leave it blank.",
  );
  await button(a, "Review election");
  await heading(a, "Check your election");
  // A session that ended is renewed in place. What was typed is kept and sent.
  await a.context().clearCookies();
  await button(a, "Create election");
  await a
    .locator(".problem", {
      hasText:
        "You’ve been signed out. Sign in again to carry on. Everything you typed is still here.",
    })
    .waitFor();
  await a.locator("button:focus", { hasText: "Sign in again" }).waitFor();
  await heading(a, "Check your election");
  // The account links go while nobody is signed in, and return with the session.
  assert.equal(await a.getByRole("button", { name: "Sign out", exact: true }).count(), 0);
  await inspect(a, "signed out while creating");
  await shots(a, "signed-out");
  await button(a, "Sign in again");
  await heading(a, "Maple Street library");
  await a.getByRole("button", { name: "Sign out", exact: true }).waitFor();
  await a.locator("h1:focus").waitFor();
  await heading(a, "Add your voters");
  await inspect(a, "empty voter list");
  await shots(a, "voter-list-empty");
  // An empty box is refused at the box.
  const voters = a.getByLabel("Voters to invite, one per line");
  await button(a, "Create invitations");
  await refused(voters, "Enter at least one voter label.");
  // The page notices by itself that the session has ended. It says so once at the top,
  // leaves focus and the typed text where they are, and carries on after a new sign-in.
  await voters.fill("Member 42");
  assert.equal(await voters.getAttribute("aria-invalid"), "false");
  await a.context().clearCookies();
  const lapsed = a.locator(".page-zone .problem", {
    hasText:
      "You’ve been signed out. Sign in again to carry on. Everything you typed is still here.",
  });
  await lapsed.waitFor();
  assert(await voters.evaluate((box) => box === document.activeElement));
  await inspect(a, "signed out on the voter list");
  await shots(a, "signed-out-list");
  await a.locator(".page-zone").getByRole("button", { name: "Sign in again", exact: true }).click();
  await lapsed.waitFor({ state: "hidden" });
  await a.getByRole("button", { name: "Sign out", exact: true }).waitFor();
  assert.equal(await voters.inputValue(), "Member 42");
  // One voter is invited first. The result says where the link is and what to do with it.
  await button(a, "Create invitations");
  // Focus goes to the result: the new link, in the row of its voter.
  await a.locator('input[id^="link-"]:focus').waitFor();
  const link = await a.getByLabel("Invitation link for Member 42").inputValue();
  assert(link.startsWith(admin.origin + "/#join="));
  assert.equal(await a.locator("input:focus").inputValue(), link);
  await a
    .locator(".add .done", {
      hasText:
        "1 invitation created. Its link is in the voter list. Send it privately to that voter.",
    })
    .waitFor();
  assert.equal(await voters.inputValue(), "");
  await heading(a, "Wait for 1 voter to enroll");
  // From here this page cannot reach the service, until the voter has enrolled.
  await a.route("**/manage/view", (route) => route.abort());
  const person = await device();
  current = person;
  const secrets: string[] = [];
  const pass = "synthetic key for test only";
  person.on("request", (req) => {
    const url = new URL(req.url());
    if (
      url.pathname.startsWith("/manage") ||
      req.postData()?.includes(pass) ||
      req.postData()?.includes("sv-key-1") ||
      url.search
    )
      secrets.push(url.pathname);
  });
  await person.setViewportSize({ width: 390, height: 844 });
  await person.goto(link);
  await heading(person, "Make your voting key");
  assert(!person.url().includes("#"));
  // The key screens use the words of the voting site and say what is wrong at the field.
  const fresh = person.getByLabel("New passphrase"),
    confirm = person.getByLabel("Confirm passphrase");
  await fresh.fill("too short");
  await confirm.fill("too short");
  await button(person, "Create key");
  await refused(fresh, "Use at least 12 characters for your passphrase.");
  await fresh.fill(pass);
  await confirm.fill(pass + "?");
  await button(person, "Create key");
  await refused(confirm, "The passphrases differ. Enter the same passphrase twice.");
  assert.equal(await fresh.getAttribute("aria-invalid"), "false");
  await inspect(person, "voting key problems");
  await shots(person, "key-problem");
  // The passphrase can be shown while it is typed.
  assert.equal(await fresh.getAttribute("type"), "password");
  await person.getByLabel("Show passphrase").check();
  assert.equal(await fresh.getAttribute("type"), "text");
  assert.equal(await confirm.getAttribute("type"), "text");
  assert.equal(await fresh.inputValue(), pass);
  await person.getByLabel("Show passphrase").uncheck();
  assert.equal(await confirm.getAttribute("type"), "password");
  await confirm.fill(pass);
  assert.equal(await asksBeforeLeaving(person), false);
  await button(person, "Create key");
  await heading(person, "Save your voting key");
  await person.locator("h2:focus").waitFor();
  // A key that exists only on this page is not lost to a stray tap on Back or Close.
  assert.equal(await asksBeforeLeaving(person), true);
  // Finishing needs the saved file and the confirmation, and says which is missing.
  await button(person, "Finish enrollment");
  await person.locator(".field-error", { hasText: "Save your voting key file first." }).waitFor();
  await refused(
    person.getByRole("checkbox"),
    "Confirm that you saved the file and can find your passphrase.",
  );
  await person.locator("button:focus", { hasText: "Save encrypted key" }).waitFor();
  await shots(person, "key-save-problem");
  const [backup] = await Promise.all([
    person.waitForEvent("download"),
    button(person, "Save encrypted key"),
  ]);
  // One name for the key file: the name the voting site saves it under.
  assert.equal(backup.suggestedFilename(), "safevote-key.json");
  const keyFile = join(root, "voter.json");
  await backup.saveAs(keyFile);
  await person.locator(".done", { hasText: "Your browser is saving safevote-key.json." }).waitFor();
  // What has been put right is no longer marked.
  assert.equal(await person.locator(".field-error:visible").count(), 1);
  await inspect(person, "voting key backup");
  await shots(person, "key-save");
  await person.getByRole("checkbox").check();
  await button(person, "Finish enrollment");
  await heading(person, "You’re on the voter list");
  // The last screen says what the voter holds, what happens next, and when and where they vote.
  await person.locator("h1:focus").waitFor();
  assert.equal(await person.title(), "SafeVote · You’re on the voter list");
  assert.equal(await asksBeforeLeaving(person), false);
  const enrolled = await person.locator("main").innerText();
  for (const expected of [
    "You are enrolled to vote in Maple Street library. You haven’t cast a ballot yet.",
    "Your voting key file, safevote-key.json.",
    "Your passphrase. Only you know it.",
    "Your organizer locks the voter list.",
    "Before voting opens, you get an election notice with the voting link and the election code.",
    "Open the voting link, choose your voting key file and enter your passphrase.",
    "They can invite you again until the voter list is locked.",
  ])
    assert(enrolled.includes(expected), expected);
  assert.match(enrolled, /Voting opens .+ and closes .+\. Open the voting link/);
  await inspect(person, "enrolled voter");
  await shots(person, "enrolled");
  const [copy] = await Promise.all([
    person.waitForEvent("download"),
    button(person, "Save the key file again"),
  ]);
  assert.equal(copy.suggestedFilename(), "safevote-key.json");
  await copy.saveAs(join(root, "voter-copy.json"));
  assert.deepEqual(read(join(root, "voter-copy.json")), read(keyFile));
  assert.deepEqual(secrets, []);
  current = a;
  // While the service cannot be reached, the list says that it may be out of date.
  const unreachable = a.getByText(
    "We can’t reach SafeVote right now, so this list may be out of date. It will update by itself when the connection returns.",
    { exact: true },
  );
  await unreachable.waitFor();
  await shots(a, "offline");
  await a.unroute("**/manage/view");
  // The list updates by itself when a voter enrolls, and says so.
  const row = (label: string): Located => a.locator(".seat").filter({ hasText: label });
  await row("Member 42").getByText("Enrolled", { exact: true }).waitFor();
  await a.locator("output", { hasText: "Member 42 has enrolled." }).waitFor({ state: "attached" });
  assert.equal(await unreachable.count(), 0);
  assert.equal(await a.getByLabel("Invitation link for Member 42").count(), 0);
  // A result that pointed to the link goes with it.
  await a.locator(".add .done").waitFor({ state: "hidden" });
  assert.equal(await a.getByText("The links you made earlier", { exact: false }).count(), 0);
  await heading(a, "Review and lock the voter list");
  await inspect(a, "voter list");
  await shots(a, "roster");
  // Several voters are pasted at once. A problem names its line and nothing is sent.
  await voters.fill("Member 43\nMember 44\nmember 43\nMember 42");
  await button(a, "Create invitations");
  await refused(
    voters,
    "Lines 1 and 3 have the same label, “member 43”. Give each voter their own.",
  );
  await a
    .locator(".add .field-error", {
      hasText: "Line 4, “Member 42”, is already on the voter list.",
    })
    .waitFor();
  assert.equal(await a.locator(".seat").count(), 1);
  // The box has grown to show every pasted line.
  assert.equal(await voters.getAttribute("rows"), "4");
  await shots(a, "add-voters-problem");
  // While a marked list is edited, the mark says what is still wrong with it.
  await voters.fill("Member 43\nMember 44\n" + "long label ".repeat(12));
  await a
    .locator(".add .field-error", {
      hasText: "Line 3 is too long for a label. Use 128 characters or fewer.",
    })
    .waitFor();
  assert.equal(await a.locator(".add .field-error p").count(), 1);
  // A mark nobody can see, such as one a spreadsheet adds, is dropped and not refused.
  await voters.fill("Member\u200B 43\nMember 44");
  assert.equal(await voters.getAttribute("aria-invalid"), "false");
  // Progress is written beside the button, which stays in place and is marked busy.
  const gate: { open?: () => void } = {};
  const held = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  await a.route("**/manage/invite", async (route) => {
    await held;
    await route.continue();
  });
  await button(a, "Create invitations");
  await a.locator(".add .working", { hasText: "Creating invitation 1 of 2…" }).waitFor();
  const creating = a.getByRole("button", { name: "Create invitations", exact: true });
  assert.equal(await creating.getAttribute("aria-disabled"), "true");
  await shots(a, "inviting");
  gate.open?.();
  // Focus goes to the first new link.
  await a.locator('input[id^="link-"]:focus').waitFor();
  await a.unroute("**/manage/invite");
  assert.equal(
    await a.locator("input:focus").inputValue(),
    await a.getByLabel("Invitation link for Member 43").inputValue(),
  );
  await a
    .locator(".add .done", {
      hasText:
        "2 invitations created. Their links are in the voter list. Send each one privately to the voter it names.",
    })
    .waitFor();
  assert.equal(await voters.inputValue(), "");
  assert.equal(await voters.getAttribute("rows"), "3");
  assert.equal(await a.locator(".seat").count(), 3);
  await heading(a, "Wait for 2 voters to enroll");
  await inspect(a, "new invitation links");
  await shots(a, "invitation-links");
  // Every link can be copied at once, each with the label of its voter, and the page says so.
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(a, "Copy all links");
  await a
    .locator("output", { hasText: "2 links copied, each with its label." })
    .waitFor({ state: "attached" });
  assert.equal(
    await a.evaluate(() => navigator.clipboard.readText()),
    "Member 43\t" +
      (await a.getByLabel("Invitation link for Member 43").inputValue()) +
      "\nMember 44\t" +
      (await a.getByLabel("Invitation link for Member 44").inputValue()),
  );
  // Withdrawing names the voter, says it cannot be undone and waits for a deliberate answer.
  const asked = a.getByRole("dialog");
  await row("Member 43").getByRole("button", { name: "Withdraw Member 43", exact: true }).click();
  await asked.getByRole("heading", { name: "Withdraw Member 43?", exact: true }).waitFor();
  await asked.getByText("This cannot be undone.", { exact: false }).waitFor();
  assert.equal(await asked.locator("button:focus").innerText(), "Keep Member 43");
  // Nothing is shown as under way while the question is open.
  assert.equal(await a.locator("button.working").count(), 0);
  await inspect(a, "withdrawal confirmation");
  await shots(a, "withdraw");
  await a.keyboard.press("Escape");
  await asked.waitFor({ state: "hidden" });
  await row("Member 43").getByText("Waiting", { exact: true }).waitFor();
  await row("Member 43").getByRole("button", { name: "Withdraw Member 43", exact: true }).click();
  await asked.getByRole("button", { name: "Withdraw Member 43", exact: true }).click();
  await row("Member 43").getByText("Withdrawn", { exact: true }).waitFor();
  await a.locator("output", { hasText: "Member 43 was withdrawn." }).waitFor({ state: "attached" });
  await row("Member 43").locator("strong:focus").waitFor();
  // A replaced link stops working. The new one appears in the same row, with focus on it.
  const replaced = await a.getByLabel("Invitation link for Member 44").inputValue();
  await a.getByRole("button", { name: "New link for Member 44", exact: true }).click();
  await asked.getByRole("heading", { name: "Make a new link for Member 44?" }).waitFor();
  await inspect(a, "new link confirmation");
  await shots(a, "new-link");
  await asked.getByRole("button", { name: "Make new link", exact: true }).click();
  await a
    .locator(".seat .done", {
      hasText: "New link ready for Member 44. The old link no longer works.",
    })
    .waitFor();
  const renewed = await a.getByLabel("Invitation link for Member 44").inputValue();
  assert.notEqual(renewed, replaced);
  assert.equal(await a.locator("input:focus").inputValue(), renewed);
  // An invitation that cannot be used gets a screen that says why and what to do.
  const stale = await device();
  current = stale;
  await stale.goto(replaced);
  await heading(stale, "This invitation can’t be used");
  await stale.getByText("Ask your organizer for a new invitation.", { exact: false }).waitFor();
  await stale
    .getByText("If you already finished enrolling with this invitation, you don’t need it again.", {
      exact: false,
    })
    .waitFor();
  // Nothing on this page can make the link work, so no button pretends to.
  assert.equal(await stale.getByRole("button").count(), 0);
  await inspect(stale, "unusable invitation");
  await shots(stale, "invitation-problem");
  await stale.context().close();
  current = a;
  // A browser that refuses to copy says so, and leaves the link selected in its field with
  // focus on it, ready to copy by hand.
  await a.evaluate(() => {
    navigator.clipboard.writeText = () =>
      Promise.reject(new DOMException("refused", "NotAllowedError"));
  });
  const shown = a.getByLabel("Invitation link for Member 44");
  await shown.evaluate((box) => {
    if (box instanceof HTMLInputElement) box.setSelectionRange(0, 0);
  });
  await a.getByRole("button", { name: "Copy link for Member 44", exact: true }).click();
  const refusal =
    "Copying is blocked in this browser. The link is selected. Copy it with your keyboard or the menu.";
  await row("Member 44").getByText(refusal, { exact: true }).waitFor();
  await announced(a, refusal);
  assert(
    await shown.evaluate(
      (box) =>
        box instanceof HTMLInputElement &&
        box === document.activeElement &&
        box.selectionStart === 0 &&
        box.selectionEnd === box.value.length,
    ),
  );
  await shots(a, "copy-blocked");
  await a.evaluate(() => Reflect.deleteProperty(navigator.clipboard, "writeText"));
  // Links are shown only until the organizer leaves the page.
  await button(a, "All elections");
  await heading(a, "Your elections");
  // Progress that is over, and the problems of the screen that was left, are not kept on
  // the page for a screen reader to come across. An announcement is written a moment
  // after it is made, so the page is given that moment first.
  await a.waitForTimeout(150);
  assert.equal(await a.locator("output").innerText(), "");
  assert.equal(await a.getByRole("alert").innerText(), "");
  // Each fact about an election has a line of its own, so neither breaks in the middle.
  const facts = await a.locator(".seat .who p span").allInnerTexts();
  assert.match(item(facts, 0), /^Opens \D+ \d+, \d{4}, /);
  assert.deepEqual(facts.slice(1), ["1 voter enrolled"]);
  await inspect(a, "election list");
  await shots(a, "elections");
  // A link that stays in place on every screen still hands focus to the new heading.
  await button(a, "My code");
  await heading(a, "Your account code");
  await a.locator("h1:focus").waitFor();
  await shots(a, "my-code");
  await button(a, "All elections");
  await heading(a, "Your elections");
  await a.locator("h1:focus").waitFor();
  // The first stop of the keyboard leads past the masthead, to the heading of the screen.
  const skip = a.getByRole("link", { name: "Skip to main content", exact: true });
  assert.equal(
    await a.evaluate(() => document.querySelector("a[href], button, input, textarea")?.id),
    "skip",
  );
  await skip.focus();
  const reach = await skip.boundingBox();
  assert(reach && reach.y >= 0 && reach.width >= 44 && reach.height >= 44);
  await shots(a, "skip-link");
  await a.keyboard.press("Enter");
  await a.locator("h1:focus").waitFor();
  assert.equal(new URL(a.url()).hash, "");
  await a.getByRole("button", { name: "Open Maple Street library", exact: true }).click();
  await heading(a, "Maple Street library");
  assert.equal(await a.getByLabel(/^Invitation link for/).count(), 0);
  // Someone who comes back is told why, and how a waiting voter gets a link again.
  await a
    .getByText(
      "The links you made earlier aren’t shown again. If a waiting voter needs theirs, use New link to replace it.",
      { exact: true },
    )
    .waitFor();
  await shots(a, "voter-list");
  await inspect(a, "voter list after returning");
  // An account-restricted invitation cannot be redeemed by the organizer or
  // opened anonymously. The private account reference stays out of the roll.
  const member = await device();
  current = member;
  await member.setViewportSize({ width: 320, height: 740 });
  await member.goto(admin.origin + "/register");
  await heading(member, "Get your account code.");
  await inspect(member, "voter sign-up");
  await shots(member, "sign-up");
  await button(member, "Create account with a passkey");
  await heading(member, "Your account code");
  await member
    .getByText("Send the code to your organizer in a private message.", { exact: true })
    .waitFor();
  await inspect(member, "account reference");
  assert(await fits(member));
  await shots(member, "account-code");
  const reference = await member.locator("code").innerText();
  assert.match(reference, /^[A-Za-z0-9_-]{43}$/);
  assert(await fits(member));
  // Copying says so to the eye and to a screen reader. The button offers it again later.
  await member.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(member, "Copy account code");
  await member.getByRole("button", { name: "Copied", exact: true }).waitFor();
  await member.locator("output", { hasText: "Copied." }).waitFor({ state: "attached" });
  assert.equal(await member.evaluate(() => navigator.clipboard.readText()), reference);
  current = a;
  // Every kind of problem names its line. Five are spelled out and the rest are counted.
  await voters.fill(
    [
      reference,
      ", " + reference,
      "Member 17, " + reference,
      "Member 18, " + reference,
      "Member 42",
      "Member 17",
      "Member 19, " + reference.slice(0, 40),
      "long label ".repeat(12),
    ].join("\n"),
  );
  await button(a, "Create invitations");
  await refused(voters, "Line 1 has an account code but no label. Put a label before the code.");
  assert.deepEqual(await a.locator(".add .field-error p").allInnerTexts(), [
    "Line 1 has an account code but no label. Put a label before the code.",
    "Line 2 has an account code but no label. Put a label before the code.",
    "Lines 3 and 4 have the same account code. Each voter needs their own.",
    "Line 5, “Member 42”, is already on the voter list.",
    "Lines 3 and 6 have the same label, “Member 17”. Give each voter their own.",
    "2 more lines have problems.",
  ]);
  assert(await fits(a));
  await shots(a, "add-voters-many-problems");
  // A cut-off account code is caught at the box, before anything is sent.
  await voters.fill("Member 17, " + reference.slice(0, 40));
  await button(a, "Create invitations");
  await refused(
    voters,
    "Line 1, “Member 17”: the account code isn’t complete. Paste all 43 characters.",
  );
  await voters.fill("Member 17, " + reference);
  await button(a, "Create invitations");
  const restricted = await a.getByLabel("Invitation link for Member 17").inputValue();
  assert(restricted.startsWith(admin.origin + "/#member="));
  await row("Member 17")
    .getByText("Only this voter’s account can use the link.", { exact: false })
    .waitFor();
  // The service refuses an account code that is already on the list. The refusal names the
  // voter at the box, and the line stays there to be put right.
  await voters.fill("Member 18, " + reference);
  await button(a, "Create invitations");
  await refused(voters, "“Member 18” or their account code is already on the voter list.");
  assert.equal(await voters.inputValue(), "Member 18, " + reference);
  assert.equal(await row("Member 18").count(), 0);
  await voters.fill("");
  const token = item(restricted.split("="), 1);
  const preview = (client: Page, path: string): Promise<number> =>
    client.evaluate(
      async ({ url, invitation }) =>
        (
          await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: invitation }),
          })
        ).status,
      { url: path, invitation: token },
    );
  assert.equal(await preview(a, "/manage/join/preview"), 400);
  assert.equal(await preview(member, "/join/preview"), 400);
  // An account the invitation was not made for is told so, and can change accounts.
  const visitor = await device();
  current = visitor;
  await visitor.goto(admin.origin + "/register");
  await button(visitor, "Create account with a passkey");
  await heading(visitor, "Your account code");
  await visitor.goto(restricted);
  await heading(visitor, "This invitation can’t be used");
  await visitor
    .getByText("This invitation also works with one account only.", { exact: false })
    .waitFor();
  await inspect(visitor, "invitation for another account");
  await shots(visitor, "invitation-other-account");
  // Trying again asks the service afresh, for someone who changed accounts in another tab.
  await button(visitor, "Try the invitation again");
  await visitor.locator("h1:focus", { hasText: "This invitation can’t be used" }).waitFor();
  await button(visitor, "Sign in with a different account");
  // Someone who is not signed in is asked to sign in, and keeps the invitation.
  await heading(visitor, "Sign in to enroll");
  // This service signs people in with a passkey only, so that is the one way offered.
  assert.equal(await visitor.locator("main").getByRole("button").count(), 1);
  assert.equal(await visitor.locator("main").getByRole("link").count(), 0);
  await inspect(visitor, "sign in to enroll");
  await shots(visitor, "invitation-sign-in");
  await visitor.context().close();
  current = member;
  await member.getByRole("button", { name: "Copy account code", exact: true }).waitFor();
  await member.goto("about:blank");
  await member.goto(restricted);
  await heading(member, "Make your voting key");
  await inspect(member, "invitation and key setup");
  assert(await fits(member));
  await shots(member, "key");
  await member.getByLabel("New passphrase").fill(pass);
  await member.getByLabel("Confirm passphrase").fill(pass);
  await button(member, "Create key");
  await Promise.all([member.waitForEvent("download"), button(member, "Save encrypted key")]);
  await member.getByRole("checkbox").check();
  await button(member, "Finish enrollment");
  await heading(member, "You’re on the voter list");
  await inspect(member, "enrolled voter on a narrow screen");
  assert(await fits(member));
  current = a;
  await row("Member 17").getByText("Enrolled", { exact: true }).waitFor();
  await a.setViewportSize({ width: 320, height: 740 });
  assert(await fits(a));
  await inspect(a, "voter list on a narrow screen");
  await row("Member 17").getByRole("button", { name: "Withdraw Member 17", exact: true }).click();
  await asked.getByText("Member 17 is enrolled.", { exact: false }).waitFor();
  assert(await fits(a));
  await asked.getByRole("button", { name: "Withdraw Member 17", exact: true }).click();
  await row("Member 17").getByText("Withdrawn", { exact: true }).waitFor();
  assert.equal(await preview(member, "/manage/join/preview"), 400);
  await a.setViewportSize({ width: 1190, height: 850 });
  // The list cannot be locked while an invitation is still out.
  await heading(a, "Wait for 1 voter to enroll");
  assert.equal(await a.getByRole("button", { name: "Review and lock voter list" }).count(), 0);
  await row("Member 44").getByRole("button", { name: "Withdraw Member 44", exact: true }).click();
  await asked
    .getByText("The invitation link you sent Member 44 will stop working.", { exact: true })
    .waitFor();
  await asked.getByRole("button", { name: "Withdraw Member 44", exact: true }).click();
  await row("Member 44").getByText("Withdrawn", { exact: true }).waitFor();
  // Locking shows what is locked and what follows, and waits for a deliberate confirmation.
  await button(a, "Review and lock voter list");
  await heading(a, "Lock the voter list?");
  const review = await a.locator("main").innerText();
  for (const expected of [
    "You are locking the voter list for Maple Street library with 1 voter.",
    "Locking cannot be undone",
    "1 voter who can vote",
    "3 withdrawn people are left out.",
    "What happens next",
    "The election team sets up voting, then sends every voter the voting link and the election code.",
  ])
    assert(review.includes(expected), expected);
  assert.deepEqual(await a.locator(".voters li").allInnerTexts(), ["Member 42"]);
  // One word for each thing: the organizer builds and locks a voter list.
  assert.doesNotMatch(review, /roster|\broll\b|signed list/i);
  await inspect(a, "voter list review");
  await shots(a, "lock");
  const agree = a.getByRole("checkbox");
  await button(a, "Lock voter list");
  await refused(
    agree,
    "Confirm that you checked the ballot and the voter list. Nothing is locked until you do.",
  );
  assert.deepEqual(await states(a), ["draft"]);
  await inspect(a, "unconfirmed lock");
  await shots(a, "lock-problem");
  await agree.check();
  // The voter list changes in another tab during the review. Nothing is locked, and the
  // way on is to review the list as it now is.
  const elsewhere = await a.context().newPage();
  elsewhere.setDefaultTimeout(9000);
  const there = (label: string): Located => elsewhere.locator(".seat").filter({ hasText: label });
  await elsewhere.goto(admin.origin);
  await elsewhere.getByRole("button", { name: "Open Maple Street library", exact: true }).click();
  await elsewhere.getByLabel("Voters to invite, one per line").fill("Member 45\nMember 46");
  await button(elsewhere, "Create invitations");
  await there("Member 46").getByText("Waiting", { exact: true }).waitFor();
  await button(a, "Lock voter list");
  await a
    .locator(".problem", {
      hasText:
        "The voter list changed while you were reviewing it. Review the latest list before you lock it.",
    })
    .waitFor();
  await a.locator("button:focus", { hasText: "Review the latest voter list" }).waitFor();
  assert.deepEqual(await states(a), ["draft"]);
  await inspect(a, "voter list changed during review");
  await shots(a, "lock-changed");
  await button(a, "Review the latest voter list");
  await heading(a, "Maple Street library");
  await a.locator("h1:focus").waitFor();
  await row("Member 46").getByText("Waiting", { exact: true }).waitFor();
  // The other tab withdraws a voter while this one is being asked about a new link for
  // them. The answer comes too late, and the page says so above the list as it now is.
  const withdrawThere = async (label: string): Promise<void> => {
    await there(label)
      .getByRole("button", { name: "Withdraw " + label, exact: true })
      .click();
    await elsewhere
      .getByRole("dialog")
      .getByRole("button", { name: "Withdraw " + label, exact: true })
      .click();
    await there(label).getByText("Withdrawn", { exact: true }).waitFor();
  };
  await a.getByRole("button", { name: "New link for Member 45", exact: true }).click();
  await asked.getByRole("heading", { name: "Make a new link for Member 45?" }).waitFor();
  await withdrawThere("Member 45");
  await asked.getByRole("button", { name: "Make new link", exact: true }).click();
  await row("Member 45").getByText("Withdrawn", { exact: true }).waitFor();
  const late =
    "Member 45 is no longer waiting, so no new link was made. The voter list now shows the latest.";
  await a.locator(".page-zone .problem", { hasText: late }).waitFor();
  await a.locator(".page-zone .feedback:focus").waitFor();
  await announced(a, late);
  await shots(a, "voter-changed");
  // Withdrawing a voter whom the other tab has just withdrawn is no failure: it is done.
  await row("Member 46").getByRole("button", { name: "Withdraw Member 46", exact: true }).click();
  await asked.getByRole("heading", { name: "Withdraw Member 46?", exact: true }).waitFor();
  await withdrawThere("Member 46");
  await elsewhere.close();
  await a.bringToFront();
  await asked.getByRole("button", { name: "Withdraw Member 46", exact: true }).click();
  await row("Member 46").getByText("Withdrawn", { exact: true }).waitFor();
  await a.locator("output", { hasText: "Member 46 was withdrawn." }).waitFor({ state: "attached" });
  await row("Member 46").locator("strong:focus").waitFor();
  assert.equal(await a.locator(".problem:visible").count(), 0);
  await button(a, "Review and lock voter list");
  await heading(a, "Lock the voter list?");
  assert((await a.locator("main").innerText()).includes("5 withdrawn people are left out."));
  await agree.check();
  // A sign-in older than fifteen minutes is renewed in place, and then the list is locked.
  await age(join(root, "organizer"));
  await button(a, "Lock voter list");
  await a.locator(".problem", { hasText: "Sign in again to lock the voter list." }).waitFor();
  await a.locator("button:focus", { hasText: "Sign in and lock voter list" }).waitFor();
  assert.deepEqual(await states(a), ["draft"]);
  assert(await agree.isChecked());
  await inspect(a, "sign in again to lock");
  await shots(a, "lock-sign-in");
  await button(a, "Sign in and lock voter list");
  await heading(a, "Ready for the election team");
  // Focus goes to the result, which says what was locked and what to do with it.
  await a.locator("#handoff:focus").waitFor();
  assert.deepEqual(await states(a), ["frozen"]);
  const handoff = await a.locator("main").innerText();
  for (const expected of [
    "Voter list locked",
    "The voter list is locked with 1 voter. Nobody can be added or removed now.",
    "Give the package to the election team, the people who run voting and the count.",
    "The check code is not the election code. Voters never need it.",
  ])
    assert(handoff.includes(expected), expected);
  assert.doesNotMatch(handoff, /roster|\broll\b|signed list/i);
  assert.equal(await a.getByRole("button", { name: /Withdraw|New link/ }).count(), 0);
  await inspect(a, "locked voter list");
  await shots(a, "locked");
  const digest = await a.locator("code").innerText();
  const [bundle] = await Promise.all([
    a.waitForEvent("download"),
    button(a, "Download election package"),
  ]);
  const bundleFile = join(root, "package.json");
  await bundle.saveAs(bundleFile);
  await a.locator(".done", { hasText: "Your browser is saving safevote-election.json." }).waitFor();
  const { roll, spec } = fieldsOf(read(bundleFile));
  assert.deepEqual(roll, [credentialFileOf(read(keyFile))[1]]);
  assert(!readFileSync(bundleFile, "utf8").includes("Member 42"));
  assert(!readFileSync(bundleFile, "utf8").includes(reference));
  await limitsRehearsal();
  await lapsedRehearsal();
  await providerRehearsal();
  current = a;
  await button(a, "Sign out");
  await heading(a, "Run a vote people can check.");
  await button(a, "Sign in with a passkey");
  await a.getByText("Maple Street library", { exact: true }).waitFor();
  const run = join(root, "election"),
    cli = (stated: string): unknown =>
      parse(
        execFileSync(process.execPath, ["remote/cli.ts", "from-frozen", run, bundleFile, stated], {
          stdio: "pipe",
          encoding: "utf8",
        }),
      );
  assert.throws(() => cli("00".repeat(32)), /invalid-frozen-roll/);
  const pin = textOf(fieldsOf(cli(digest))["pin"]);
  assert(isElectionSpec(spec));
  vote = await serve(join(run, "intake"), {
    port: 0,
    clock: () => spec.start + 15,
    organizerUrl: admin.origin,
  });
  const site = vote.origin.replace("127.0.0.1", "localhost");
  const ballot = site + "/#pin=" + pin;
  // The voter page reads the service clock from the Date header of the election
  // reply. Intake runs on its own clock here, so the header is set to match it.
  const onServiceClock = async (page: Page): Promise<void> => {
    await page.route(site + "/election", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), date: new Date((spec.start + 15) * 1000).toUTCString() },
      });
    });
  };
  // The voter screens only this journey reaches. Each fits a 320px window, and
  // is pictured on a phone and on a desktop when captures are asked for.
  const voterShot = async (page: Page, name: string): Promise<void> => {
    await page.setViewportSize({ width: 320, height: 700 });
    assert(await fits(page), name + " reflows at 320px");
    if (process.env["SV_SCREENSHOTS"])
      for (const [suffix, size] of [
        ["", { width: 390, height: 844 }],
        ["-desktop", { width: 1240, height: 850 }],
      ] as const) {
        await page.setViewportSize(size);
        // A capture taken in the same moment as a viewport change can repeat part of the old frame.
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
        );
        await shot(page, "voter-" + name + suffix);
      }
    await page.setViewportSize({ width: 1190, height: 850 });
  };
  const fallback = await device(false);
  current = fallback;
  await onServiceClock(fallback);
  await fallback.goto(ballot);
  await button(fallback, "Continue");
  await fallback.setInputFiles("#key", keyFile);
  await fallback.fill("#pass", pass);
  await button(fallback, "Open ballot");
  await heading(fallback, "Step 2 of 5 Make it easier to return");
  // Going Back drops the offer. Forward cannot restore a file and passphrase to save.
  await fallback.goBack();
  await heading(fallback, "Step 2 of 5 Unlock your ballot");
  const locked = await fallback.evaluate(() => JSON.stringify(history.state));
  await fallback.goForward();
  await fallback.waitForFunction((mark) => JSON.stringify(history.state) === mark, locked);
  await heading(fallback, "Step 2 of 5 Unlock your ballot");
  assert.equal(await fallback.inputValue("#pass"), "");
  assert.equal(await fallback.inputValue("#key"), "");
  await fallback.setInputFiles("#key", keyFile);
  await fallback.fill("#pass", pass);
  await button(fallback, "Open ballot");
  await heading(fallback, "Step 2 of 5 Make it easier to return");
  await voterShot(fallback, "passkey-offer");
  await button(fallback, "Save with a passkey");
  await fallback.locator("#error:not(:empty)").waitFor();
  await checkPage(fallback, "unsupported passkey");
  await voterShot(fallback, "passkey-unsupported");
  assert.equal(await fallback.evaluate((code) => SafeVoteVault.has(code), pin), false);
  await button(fallback, "Skip for now");
  await fallback.getByLabel("Yes", { exact: true }).waitFor();
  await fallback.context().close();
  current = person;
  await onServiceClock(person);
  await person.goto("about:blank");
  await person.goto(ballot);
  await button(person, "Continue");
  await person.setInputFiles("#key", keyFile);
  await person.fill("#pass", pass);
  await button(person, "Open ballot");
  await button(person, "Save with a passkey");
  await person.getByLabel("Yes", { exact: true }).waitFor();
  await person.goto("about:blank");
  await person.goto(ballot);
  await button(person, "Continue");
  await heading(person, "Step 2 of 5 Unlock your ballot");
  await person.getByRole("button", { name: "Use passkey", exact: true }).waitFor();
  await checkPage(person, "unlock with a passkey");
  await voterShot(person, "passkey-unlock");
  await button(person, "Use passkey");
  await person.getByLabel("Yes", { exact: true }).check();
  await button(person, "Review ballot");
  await button(person, "Cast ballot");
  await heading(person, "Step 5 of 5 Ballot received");
  assert.deepEqual(secrets, []);
  await person.goto("about:blank");
  await person.goto(ballot);
  // A tampered local copy must fail authenticated decryption.
  await person.evaluate(
    (code) =>
      new Promise<void>((resolve, reject) => {
        const db = indexedDB.open("safevote.device", 1);
        db.addEventListener("success", () => {
          const tx = db.result.transaction("keys", "readwrite"),
            store = tx.objectStore("keys");
          const req: IDBRequest<unknown> = store.get(code);
          req.addEventListener("success", () => {
            const saved = req.result;
            if (
              typeof saved === "object" &&
              saved !== null &&
              "box" in saved &&
              typeof saved.box === "object" &&
              saved.box !== null &&
              "wrapped" in saved.box &&
              saved.box.wrapped instanceof ArrayBuffer
            ) {
              const bytes = new Uint8Array(saved.box.wrapped);
              bytes[0] = (bytes[0] ?? 0) ^ 1;
              store.put(saved, code);
            } else reject(new Error("no saved key to change"));
          });
          tx.addEventListener("complete", () => {
            db.result.close();
            resolve();
          });
          tx.addEventListener("abort", () => reject(tx.error));
        });
        db.addEventListener("error", () => reject(db.error));
      }),
    pin,
  );
  await button(person, "Continue");
  await button(person, "Use passkey");
  await person.getByText("That passkey does not match", { exact: false }).waitFor();
  await person.getByText("Manage this device", { exact: true }).click();
  await checkPage(person, "saved key removal");
  await voterShot(person, "passkey-manage");
  await button(person, "Remove saved key");
  // The page asks in its own dialog before it removes the saved key.
  const removal = person.getByRole("dialog", {
    name: "Remove the saved key from this browser?",
    exact: true,
  });
  await removal.waitFor();
  // Nothing is removed, and nothing says so, until the voter has answered.
  assert.equal(await person.locator("#progress").innerText(), "");
  await voterShot(person, "passkey-remove");
  await removal.getByRole("button", { name: "Remove the saved key", exact: true }).click();
  await person.locator("#key").waitFor();
  await person.getByText("The saved key was removed from this browser.").waitFor();
  assert.equal(await person.evaluate((code) => SafeVoteVault.has(code), pin), false);
  await signedRehearsal();
  assert.deepEqual(failures, []);
  console.log(
    "Organizer passkey registration and login, invitation, voting key setup, frozen handoff, PRF save/unlock, cast and removal passed.",
  );
} catch (err) {
  if (current) {
    console.error((await current.locator("body").innerText()).slice(0, 450));
    await shot(current, "failure");
  }
  throw err;
} finally {
  await browser?.close();
  for (const service of [admin, guarded, vote])
    if (service) await new Promise((resolve) => service.server.close(resolve));
  rmSync(root, { recursive: true, force: true });
}

async function signedRehearsal(): Promise<void> {
  offline("keygen", "issuer");
  offline("keygen", "reviewer");
  offline("policy", "D1", "B2", "issuer.pub", "reviewer.pub", "policy");
  guarded = await startOrganizer(local("guarded"), { port: 0, policy: read(local("policy")) });
  const organizer = await device(),
    member = await device();
  const download = async (name: string, file: string): Promise<void> => {
    const [saved] = await Promise.all([
      organizer.waitForEvent("download"),
      button(organizer, name),
    ]);
    await saved.saveAs(local(file));
  };
  current = member;
  await member.goto(guarded.origin + "/register");
  await button(member, "Create account with a passkey");
  await heading(member, "Your account code");
  // In the signed workflow the code goes to the issuer, not to the organizer.
  await member
    .getByText("Send the code privately to the person preparing the signed roster.", {
      exact: true,
    })
    .waitFor();
  const accountCode = await member.locator("code").innerText();
  const id = "53".repeat(16);
  writeFileSync(
    local("source"),
    JSON.stringify([{ id, accountCode, district: "D1", style: "B2" }]),
  );
  current = organizer;
  await organizer.goto(guarded.origin);
  await button(organizer, "Create account with a passkey");
  await button(organizer, "Create election");
  await organizer.getByLabel("Election name").fill("North ward practice");
  await organizer.getByLabel("Question or office").fill("Expand the garden?");
  await organizer.getByLabel("Choices, one per line").fill("Yes\nNo");
  await button(organizer, "Review election");
  await button(organizer, "Create election");
  const upload = organizer.getByLabel("Signed roster file", { exact: true });
  await upload.waitFor();
  assert.equal(await organizer.getByLabel("Voters to invite, one per line").count(), 0);
  await heading(organizer, "Import the signed roster");
  await inspect(organizer, "signed roster import");
  await shots(organizer, "signed-roster-import");
  // One place says who does what in the signed workflow.
  const roles = organizer.getByText("Who does what?", { exact: true });
  await roles.click();
  for (const role of [
    "You, the organizer, set up the ballot and invite the voters.",
    "The issuer decides who may vote and signs the roster.",
    "The reviewer independently checks the voter list and the ballot, and signs an approval before you lock.",
    "The election team runs voting and the count.",
  ])
    await organizer.getByText(role, { exact: true }).waitFor();
  await inspect(organizer, "who does what");
  await shots(organizer, "signed-roles");
  await roles.click();
  // The issuer’s file is a signed roster. What the organizer builds is still the voter list.
  assert.doesNotMatch(
    await organizer.locator("main").innerText(),
    /signed list|signed voter list|voter roster/i,
  );
  // A missing or forged file is refused at the file field.
  await button(organizer, "Import signed roster");
  await refused(upload, "Choose the signed roster file the issuer sent you.");
  await download("Download roster request", "request");
  await organizer
    .locator(".done", { hasText: "Your browser is saving safevote-request.json." })
    .waitFor();
  offline("issue", "policy", "request", "source", "issuer.pem", "roster.json");
  const signed = fieldsOf(read(local("roster.json")));
  assert(!JSON.stringify(signed).includes(accountCode));
  await upload.setInputFiles({
    name: "forged.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...signed, signature: "A".repeat(86) })),
  });
  await button(organizer, "Import signed roster");
  await refused(
    upload,
    "This file wasn’t signed by the issuer this service expects. Choose the signed roster the issuer sent for this election.",
  );
  await shots(organizer, "signed-roster-problem");
  await upload.setInputFiles(local("roster.json"));
  await button(organizer, "Import signed roster");
  await heading(organizer, "Still to invite");
  await organizer.locator("h3:focus", { hasText: "Still to invite" }).waitFor();
  await organizer.setViewportSize({ width: 320, height: 740 });
  await inspect(organizer, "signed roster invitation");
  await shot(organizer, "signed-roster-mobile");
  await shots(organizer, "signed-roster-to-invite");
  await organizer.getByRole("button", { name: "Create invitation for " + id, exact: true }).click();
  const link = await organizer.getByLabel("Invitation link for " + id).inputValue();
  assert(link.startsWith(guarded.origin + "/#member="));
  assert.equal(await organizer.locator("input:focus").inputValue(), link);
  assert(await fits(organizer));
  await shots(organizer, "signed-roster-invited");
  const token = item(link.split("="), 1);
  assert.equal((await probe(organizer, "/manage/join/preview", { token })).status, 400);
  assert.equal((await probe(member, "/join/preview", { token })).status, 401);
  current = member;
  await member.goto(link);
  await heading(member, "Make your voting key");
  const passphrase = "a synthetic exercise only";
  await member.getByLabel("New passphrase").fill(passphrase);
  await member.getByLabel("Confirm passphrase").fill(passphrase);
  await button(member, "Create key");
  const [backup] = await Promise.all([
    member.waitForEvent("download"),
    button(member, "Save encrypted key"),
  ]);
  await backup.saveAs(local("guarded-key"));
  await member.getByRole("checkbox").check();
  await button(member, "Finish enrollment");
  await heading(member, "You’re on the voter list");
  current = organizer;
  // The list notices the enrollment by itself, and then offers the review.
  await button(organizer, "Review and lock voter list");
  await heading(organizer, "Independent review");
  await inspect(organizer, "independent roster review");
  await shots(organizer, "signed-lock");
  await download("Download review packet", "review");
  const packet = fieldsOf(read(local("review")));
  const unapproved = await probe(organizer, "/manage/freeze", {
    id: fieldsOf(packet["request"])["id"],
    revision: packet["revision"],
  });
  assert.equal(fieldsOf(unapproved.body)["error"], "approval-required");
  const inspected = fieldsOf(parse(offline("inspect", "policy", "roster.json", "review")));
  assert.deepEqual(inspected["voterIds"], [id]);
  offline(
    "approve",
    "policy",
    "roster.json",
    "review",
    textOf(inspected["reviewDigest"]),
    "reviewer.pem",
    "approval.json",
  );
  // Locking without the approval or the confirmation is refused at each of them.
  const approval = organizer.getByLabel("Reviewer’s approval");
  await button(organizer, "Lock voter list");
  await refused(approval, "Choose the approval file the reviewer sent you.");
  await refused(
    organizer.getByRole("checkbox"),
    "Confirm that you checked the ballot and the voter list. Nothing is locked until you do.",
  );
  assert(await fits(organizer));
  await shots(organizer, "signed-lock-problem");
  await organizer.getByRole("checkbox").check();
  // A file that is not the reviewer’s approval is refused at the approval field.
  await approval.setInputFiles(local("roster.json"));
  await button(organizer, "Lock voter list");
  await refused(approval, /reviewer/);
  assert.deepEqual(await states(organizer), ["draft"]);
  await approval.setInputFiles(local("approval.json"));
  await button(organizer, "Lock voter list");
  await heading(organizer, "Ready for the election team");
  await inspect(organizer, "approved election package");
  await shots(organizer, "signed-locked");
  await download("Download election package", "approved");
  const verified = offline(
    "verify",
    "policy",
    "roster.json",
    "review",
    "approval.json",
    "approved",
  ).trim();
  assert.equal(verified, await organizer.locator("code").innerText());
  const released = fieldsOf(read(local("approved")));
  assert.deepEqual(released["roll"], [credentialFileOf(read(local("guarded-key")))[1]]);
  for (const value of [accountCode, id, textOf(signed["signature"]), token])
    assert(!JSON.stringify(released).includes(value));
  // A second election on the same service. Everyone on its signed roster is invited in
  // one step, and withdrawing one of them says what that means for locking.
  const second = await device();
  current = second;
  await second.goto(guarded.origin + "/register");
  await button(second, "Create account with a passkey");
  await heading(second, "Your account code");
  const secondId = "54".repeat(16);
  writeFileSync(
    local("source-two"),
    JSON.stringify([
      { id, accountCode, district: "D1", style: "B2" },
      {
        id: secondId,
        accountCode: await second.locator("code").innerText(),
        district: "D1",
        style: "B2",
      },
    ]),
  );
  await second.context().close();
  current = organizer;
  await button(organizer, "All elections");
  await button(organizer, "New election");
  await organizer.getByLabel("Election name").fill("South ward practice");
  await organizer.getByLabel("Question or office").fill("Plant more trees?");
  await organizer.getByLabel("Choices, one per line").fill("Yes\nNo");
  await button(organizer, "Review election");
  await button(organizer, "Create election");
  await heading(organizer, "Import the signed roster");
  await download("Download roster request", "request-two");
  offline("issue", "policy", "request-two", "source-two", "issuer.pem", "roster-two.json");
  await upload.setInputFiles(local("roster-two.json"));
  await button(organizer, "Import signed roster");
  await heading(organizer, "Invite 2 more people from the signed roster");
  await button(organizer, "Create all invitations");
  await organizer.locator('input[id^="link-"]:focus').waitFor();
  for (const each of [id, secondId])
    assert(
      (await organizer.getByLabel("Invitation link for " + each).inputValue()).startsWith(
        guarded.origin + "/#member=",
      ),
    );
  await organizer
    .locator("output", {
      hasText:
        "2 invitations created. Their links are in the voter list. Send each one privately to the voter it names.",
    })
    .waitFor({ state: "attached" });
  assert.equal(await organizer.getByRole("button", { name: /^Create/ }).count(), 0);
  await inspect(organizer, "signed roster with everyone invited");
  await shots(organizer, "signed-roster-all");
  await organizer.getByRole("button", { name: "Withdraw " + id, exact: true }).click();
  const asked = organizer.getByRole("dialog");
  await asked
    .getByText(
      id +
        " stays on the signed roster, so you cannot lock the voter list until they enroll again.",
      { exact: true },
    )
    .waitFor();
  assert(await fits(organizer));
  await inspect(organizer, "withdrawal from a signed roster");
  await shots(organizer, "signed-withdraw");
  await asked.getByRole("button", { name: "Keep " + id, exact: true }).click();
  await asked.waitFor({ state: "hidden" });
  console.log(
    "Signed roster import, restricted enrollment, independent approval and verified package passed.",
  );
}

// The caps and the request limit of the portal are explained where they stop the organizer.
async function limitsRehearsal(): Promise<void> {
  const limited = await startOrganizer(local("limited"), {
    port: 0,
    limits: { elections: 1, invitations: 2 },
    rateLimits: { manage: 6 },
  });
  const page = await device();
  try {
    current = page;
    await page.goto(limited.origin);
    await button(page, "Create account with a passkey");
    await button(page, "Create election");
    await page.getByLabel("Election name").fill("Birch Lane hall");
    await page.getByLabel("Question or office").fill("Repair the roof?");
    await page.getByLabel("Choices, one per line").fill("Yes\nNo");
    await button(page, "Review election");
    await button(page, "Create election");
    await heading(page, "Birch Lane hall");
    // The third invitation is over the cap. The two that were made are kept and the
    // line that was not stays in the box.
    const voters = page.getByLabel("Voters to invite, one per line");
    await voters.fill("Member A\nMember B\nMember C");
    await button(page, "Create invitations");
    await refused(
      voters,
      "This election has used every invitation link it is allowed, counting replaced links. Ask the person who runs this SafeVote service to raise the limit.",
    );
    await page
      .locator(".field-error", {
        hasText: "2 invitations were created. The lines still in the box were not.",
      })
      .waitFor();
    assert.equal(await voters.inputValue(), "Member C");
    assert.equal(await page.locator(".seat").count(), 2);
    await inspect(page, "invitation limit");
    await shots(page, "invitation-limit");
    // A second election is over the cap of this account. The reviewed ballot stays on screen.
    await button(page, "All elections");
    await button(page, "New election");
    await page.getByLabel("Election name").fill("Birch Lane garden");
    await page.getByLabel("Question or office").fill("Plant an orchard?");
    await page.getByLabel("Choices, one per line").fill("Yes\nNo");
    await button(page, "Review election");
    await button(page, "Create election");
    await page
      .locator(".problem", {
        hasText:
          "This account has created as many elections as it is allowed, and elections can’t be deleted.",
      })
      .waitFor();
    await heading(page, "Check your election");
    await inspect(page, "election limit");
    await shots(page, "election-limit");
    await button(page, "Back to elections");
    await page.getByRole("button", { name: "Open Birch Lane hall", exact: true }).click();
    await heading(page, "Birch Lane hall");
    // The seventh change within a minute is over the request limit, and nothing is lost.
    const asked = page.getByRole("dialog");
    const row = (label: string): Located => page.locator(".seat").filter({ hasText: label });
    await page.getByRole("button", { name: "Withdraw Member A", exact: true }).click();
    await asked.getByRole("button", { name: "Withdraw Member A", exact: true }).click();
    await row("Member A").getByText("Withdrawn", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Withdraw Member B", exact: true }).click();
    await asked.getByRole("button", { name: "Withdraw Member B", exact: true }).click();
    await row("Member B")
      .locator(".problem", {
        hasText:
          "That was a lot of requests in a short time. Wait a minute, then try again. Nothing you typed is lost.",
      })
      .waitFor();
    await row("Member B").getByText("Waiting", { exact: true }).waitFor();
    await inspect(page, "request limit");
    await shots(page, "request-limit");
    // A page that failed stays open, so the failure can be described from it.
    await page.context().close();
  } finally {
    limited.server.closeAllConnections();
    await new Promise((resolve) => limited.server.close(resolve));
  }
}

// An election whose voter list was not locked before voting was due to open can no
// longer be used. The page notices by itself and says what to do.
async function lapsedRehearsal(): Promise<void> {
  const late = await startOrganizer(local("late"), { port: 0 });
  const page = await device(),
    invited = await device();
  try {
    current = page;
    await page.goto(late.origin);
    await button(page, "Create account with a passkey");
    await button(page, "Create election");
    await page.getByLabel("Election name").fill("Cedar Row shed");
    await page.getByLabel("Question or office").fill("Paint the shed?");
    await page.getByLabel("Choices, one per line").fill("Yes\nNo");
    await page.getByLabel("Voting opens").fill(soon(7));
    await button(page, "Review election");
    await button(page, "Create election");
    await heading(page, "Add your voters");
    await page.getByLabel("Voters to invite, one per line").fill("Member 7");
    await button(page, "Create invitations");
    const link = await page.getByLabel("Invitation link for Member 7").inputValue();
    const patient = { timeout: 20000 };
    await page.getByRole("heading", { name: "Enrollment ended", exact: true }).waitFor(patient);
    await page.getByText(/^Voting was due to open .+\.$/).waitFor();
    await page
      .getByText(
        "The voter list was not locked before voting was due to open, so this election can’t be used. Create a new election with a later opening time.",
        { exact: true },
      )
      .waitFor();
    // Nothing that would change the list is offered, and the dead link is not shown.
    const row = page.locator(".seat").filter({ hasText: "Member 7" });
    await row.getByText("Expired", { exact: true }).waitFor();
    // The count above the list uses the same word as the row. Nobody is waiting any more.
    assert.match(await page.locator(".summary li").nth(1).innerText(), /^1\s+Expired$/);
    assert.equal(await page.getByLabel(/^Invitation link for/).count(), 0);
    assert.equal(
      await page.getByRole("button", { name: /Withdraw|New link|Create invitations/ }).count(),
      0,
    );
    await inspect(page, "enrollment ended");
    await shots(page, "ended");
    // The invited voter is told why the link no longer works.
    current = invited;
    await invited.goto(link);
    await heading(invited, "This invitation has expired");
    await invited
      .getByText(
        "An invitation stops working after seven days, and when voting opens. Ask your organizer whether you can still get a new one.",
        { exact: true },
      )
      .waitFor();
    await inspect(invited, "expired invitation");
    await shots(invited, "invitation-expired");
    current = page;
    await button(page, "All elections");
    await page.locator(".status", { hasText: "Enrollment ended" }).waitFor();
    await page.context().close();
    await invited.context().close();
  } finally {
    late.server.closeAllConnections();
    await new Promise((resolve) => late.server.close(resolve));
  }
}

// A service that also offers Google sign-in. A page that cannot open offers another try,
// an invitation that needs an account says how to use Google without losing the
// invitation, and a sign-in that brings up another account says whose elections are
// shown. Nothing here contacts Google.
async function providerRehearsal(): Promise<void> {
  const social = await startOrganizer(local("social"), {
    port: 0,
    google: { clientId: "demo-client", clientSecret: "example-secret" },
  });
  const page = await device();
  try {
    current = page;
    await page.route("**/manage/session", (route) => route.abort());
    await page.goto(social.origin);
    const unreachable = "We couldn’t reach SafeVote. Check your connection and try again.";
    await page.locator("h1:focus", { hasText: "This page didn’t open" }).waitFor();
    await page.locator("#screen .narrow p", { hasText: unreachable }).waitFor();
    await announced(page, unreachable);
    await inspect(page, "page that could not open");
    await shots(page, "open-problem");
    await page.unroute("**/manage/session");
    await button(page, "Try again");
    await heading(page, "Run a vote people can check.");
    await page.getByRole("button", { name: "Continue with Google", exact: true }).waitFor();
    await inspect(page, "sign-in with Google offered");
    await shots(page, "sign-in-google");
    await page.goto(
      social.origin +
        "/manage/auth/callback/google?error=access_denied&error_description=private-marker",
    );
    await heading(page, "Run a vote people can check.");
    await announced(page, "Google sign-in didn’t finish. Try again or use a passkey.");
    assert.equal(page.url(), social.origin + "/");
    assert(!(await page.locator("body").innerText()).includes("private-marker"));
    await page.route(
      "**/manage/auth/sign-in/social",
      (route) => route.fulfill({ json: { url: "https://untrusted.invalid/" } }),
      { times: 1 },
    );
    await button(page, "Continue with Google");
    await announced(
      page,
      "The Google sign-in address wasn’t recognized. SafeVote kept you on this page. Try signing in with a passkey.",
    );
    assert.equal(page.url(), social.origin + "/");
    await page.goto("about:blank");
    await page.goto(social.origin + "/#member=" + "A".repeat(43));
    await heading(page, "Sign in to enroll");
    await page
      .getByText(
        "Use Google to sign in? Open the sign-up page in another tab, sign in there, then come back to this tab.",
        { exact: true },
      )
      .waitFor();
    const other = page.getByRole("link", { name: "Open sign-in in another tab", exact: true });
    assert.equal(await other.getAttribute("href"), "/register");
    await page.getByRole("button", { name: "I’ve signed in. Continue", exact: true }).waitFor();
    await inspect(page, "sign in to enroll with Google offered");
    await shots(page, "invitation-sign-in-google");
    // This device holds the passkey of one account, and is signed in to another whose
    // passkey is elsewhere. When that session ends, signing in again brings up the first
    // account. What was typed for the other is not sent, and the page says what it shows.
    await page.goto("about:blank");
    await page.goto(social.origin);
    await button(page, "Create account with a passkey");
    await heading(page, "Your elections");
    const lender = await device();
    current = lender;
    await lender.goto(social.origin);
    await button(lender, "Create account with a passkey");
    await heading(lender, "Your elections");
    const borrowed = await lender.context().cookies();
    await lender.context().close();
    current = page;
    await page.context().clearCookies();
    await page.context().addCookies(borrowed);
    await page.goto("about:blank");
    await page.goto(social.origin);
    await button(page, "Create election");
    await page.getByLabel("Election name").fill("Cedar Close garden");
    await page.getByLabel("Question or office").fill("Add a pond?");
    await page.getByLabel("Choices, one per line").fill("Yes\nNo");
    await button(page, "Review election");
    await heading(page, "Check your election");
    await page.context().clearCookies();
    await button(page, "Create election");
    await page.locator("button:focus", { hasText: "Sign in again" }).waitFor();
    await page.getByRole("button", { name: "Sign in again with Google", exact: true }).waitFor();
    await inspect(page, "signed out where Google is offered");
    await shots(page, "signed-out-google");
    await button(page, "Sign in again");
    await heading(page, "Your elections");
    const switched =
      "You signed in to a different account, so your last step was not carried out. These are this account’s elections.";
    await page.locator(".page-zone .done", { hasText: switched }).waitFor();
    await page.locator("output", { hasText: switched }).waitFor({ state: "attached" });
    await page.locator("h1:focus").waitFor();
    assert.deepEqual(await states(page), []);
    await inspect(page, "signed in to a different account");
    await shots(page, "account-switched");
    await page.context().close();
  } finally {
    social.server.closeAllConnections();
    await new Promise((resolve) => social.server.close(resolve));
  }
}

/**
 * A local date and time a few seconds ahead, as a date field takes it. A whole
 * minute is avoided, because the browser writes it without its seconds.
 */
function soon(seconds: number): string {
  let at = new Date(Math.ceil(Date.now() / 1000 + seconds) * 1000);
  if (at.getSeconds() === 0) at = new Date(at.getTime() + 1000);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

/** An element found on a page. */
type Located = ReturnType<Page["locator"]>;

/**
 * Runs the accessibility checks, and measures every control. Each is at least
 * 44 CSS pixels in both directions. A checkbox is pressed through its row.
 */
async function inspect(page: Page, screen: string): Promise<void> {
  await checkPage(page, screen);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a[href], input, textarea, summary")]
      .map((control) =>
        control instanceof HTMLInputElement && control.type === "checkbox"
          ? (control.closest("label") ?? control)
          : control,
      )
      .filter((control) => control.getClientRects().length > 0 && !control.matches(".skip"))
      .map((control) => ({
        box: control.getBoundingClientRect(),
        name: control.innerText || control.getAttribute("aria-label") || control.id,
      }))
      .filter(({ box }) => box.width < 44 || box.height < 44)
      .map(({ box, name }) => name + " " + Math.round(box.width) + "x" + Math.round(box.height)),
  );
  assert.deepEqual(small, [], screen + " has controls smaller than 44 pixels");
}

/** Waits for a field to be marked invalid, with this message tied to it and shown beside it. */
async function refused(field: Located, message: string | RegExp): Promise<void> {
  const id = await field.getAttribute("id");
  assert(id);
  const problem = field.page().locator(`[id="${id}-error"]`);
  await problem.getByText(message, { exact: true }).waitFor();
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  assert((await field.getAttribute("aria-describedby"))?.split(" ").includes(id + "-error"));
  // The same words reach a screen reader at once.
  await announced(field.page(), await problem.locator("p").first().innerText());
}

/** Waits for the page’s alert region to hold this message. */
async function announced(page: Page, message: string): Promise<void> {
  await page.getByRole("alert").getByText(message, { exact: true }).waitFor({ state: "attached" });
}

/** Whether the browser would ask before this page is closed or left. */
function asksBeforeLeaving(page: Page): Promise<boolean> {
  return page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
}

/** The state of each election of the signed-in organizer, as the service holds it. */
function states(page: Page): Promise<unknown[]> {
  return page.evaluate(async () => {
    const list: unknown = await (await fetch("/manage/elections")).json();
    return Array.isArray(list)
      ? list.map((entry: unknown) =>
          typeof entry === "object" && entry !== null && "state" in entry ? entry.state : null,
        )
      : [];
  });
}

/** Makes every sign-in of this portal older than the fifteen minutes that locking allows. */
async function age(directory: string): Promise<void> {
  const { DatabaseSync } = await import("node:sqlite");
  const accounts = new DatabaseSync(join(directory, "identity.sqlite"));
  try {
    accounts
      .prepare("UPDATE session SET createdAt=?")
      .run(new Date(Date.now() - 16 * 60000).toISOString());
  } finally {
    accounts.close();
  }
}

/** Captures the screen at the desktop and the phone size, then restores the size in use. */
async function shots(page: Page, name: string): Promise<void> {
  if (!process.env["SV_SCREENSHOTS"]) return;
  const size = page.viewportSize();
  for (const [width, height, suffix] of [
    [1190, 850, ""],
    [390, 844, "-phone"],
  ] as const) {
    await page.setViewportSize({ width, height });
    // A capture taken before the new layout is painted repeats part of the old one.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await shot(page, name + suffix);
  }
  if (size) await page.setViewportSize(size);
}
