// Real WebAuthn ceremonies against Better Auth, using Chromium's virtual
// authenticators. Only the assigned review is a stand-in.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ElectionReview } from "../remote/organizer/review-port.ts";
import { startOrganizer } from "../remote/organizer/server.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { checkPage } from "./accessibility.ts";
import { launchChromium, type Page } from "./browser.ts";
import { virtualPasskey } from "./virtual-passkey.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function screen(page: Page, title: string) {
  await page.getByRole("heading", { name: title, level: 1, exact: true }).waitFor();
  await page.locator("h1:focus").waitFor();
  assert.equal(await page.title(), en["page.title"].replace("{title}", title));
}
async function inspect(page: Page, label: string) {
  await checkPage(page, label);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label);
  const small = await page
    .locator("button:visible, a[href]:visible:not(.skip)")
    .evaluateAll((controls) =>
      controls
        .filter((control) => {
          const box = control.getBoundingClientRect();
          return box.width < 44 || box.height < 44;
        })
        .map((control) => control.textContent),
    );
  assert.deepEqual(small, [], label + " has controls smaller than 44 pixels");
}
async function accountCode(page: Page) {
  await screen(page, en["code.title"]);
  const value = await page.locator("code").innerText();
  assert.match(value, /^[A-Za-z0-9_-]{43}$/);
  return value;
}

const root = mkdtempSync(join(tmpdir(), "sv-organizer-account-"));
const browser = await launchChromium(process.env["CHROMIUM"]);
const failures: string[] = [];
const requests: string[] = [];
async function device() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("request", (request) => requests.push(request.url(), request.postData() ?? ""));
  await virtualPasskey(page);
  return page;
}
const schedule = {
  opens: 1_893_456_001,
  closes: 1_893_542_402,
  publicUntil: 1_896_134_403,
  archiveUntil: 1_924_992_004,
};
const review: ElectionReview = {
  schedule,
  title: "Library hours",
  question: "Open on Sundays?",
  registrations: [
    { handle: "01".repeat(32), style: "west" },
    { handle: "02".repeat(32), style: "west" },
    { handle: "03".repeat(32), style: "east" },
  ],
  definition: "04".repeat(32),
  roll: "05".repeat(32),
  code: "06".repeat(32),
  approved: false,
};

async function signOutElsewhere(page: Page, origin: string) {
  await button(page, en["nav.allElections"]).click();
  await page.getByTestId("review.approve").waitFor();
  await page.getByRole("heading", { name: en["review.schedule"], exact: true }).waitFor();
  const panel = page.getByTestId("review.schedule");
  assert.deepEqual(await panel.locator("dt").allTextContents(), [
    en["review.opens"],
    en["review.closes"],
    en["review.publicUntil"],
    en["review.archiveUntil"],
  ]);
  const times = [
    "2030-01-01T00:00:01Z",
    "2030-01-02T00:00:02Z",
    "2030-02-01T00:00:03Z",
    "2031-01-01T00:00:04Z",
  ];
  assert.deepEqual(await panel.locator("time").allTextContents(), times);
  await inspect(page, "scheduled election review");
  const elsewhere = await page.context().newPage();
  try {
    elsewhere.on("pageerror", (error) => failures.push(error.message));
    await elsewhere.goto(origin);
    await elsewhere.getByTestId("review.approve").waitFor();
    await button(elsewhere, en["review.approveSchedule"]).click();
    await elsewhere.getByTestId("review.approved").waitFor();
    assert.deepEqual(
      await elsewhere.getByTestId("review.schedule").locator("time").allTextContents(),
      times,
    );
    await page.getByText(review.code, { exact: true }).waitFor();
    // Both windows stay visible. A refocus, reload or visibility change
    // could fetch the signed-out session and mask a missed notification.
    assert.equal(await elsewhere.evaluate(() => document.visibilityState), "visible");
    assert.equal(await page.evaluate(() => document.visibilityState), "visible");
    const events = await page.evaluateHandle(() => {
      const seen: string[] = [];
      window.addEventListener("focus", () => seen.push("focus"));
      document.addEventListener("visibilitychange", () => seen.push(document.visibilityState));
      return seen;
    });
    await button(elsewhere, en["account.signOut"]).click();
    await screen(elsewhere, en["welcome.organizer.title"]);
    await screen(page, en["welcome.organizer.title"]);
    assert.deepEqual(await events.jsonValue(), []);
    assert.equal(await page.getByTestId("review.panel").count(), 0);
    assert.equal(await button(page, en["account.myCode"]).count(), 0);
    assert.equal(await button(page, en["account.signOut"]).count(), 0);
    assert.equal(await page.getByText(review.code, { exact: true }).count(), 0);
  } finally {
    await elsewhere.close();
  }
}

async function accounts() {
  let assigned: string | undefined;
  const { origin, server } = await startOrganizer(join(root, "accounts"), {
    port: 0,
    review: (_issuer, reference) =>
      reference === assigned
        ? {
            read: () => review,
            approve: (scope) => {
              const { definition, roll, code } = review;
              assert.deepEqual(scope, { definition, roll, code, schedule });
              return { ...review, approved: true };
            },
          }
        : undefined,
  });
  try {
    const page = await device();
    await page.goto(origin);
    await screen(page, en["welcome.organizer.title"]);
    await inspect(page, "organizer sign-in");
    assert.equal(await button(page, en["welcome.google"]).count(), 0);
    const tab = await page.context().newPage();
    await tab.goto(origin);
    await screen(tab, en["welcome.organizer.title"]);
    await page.bringToFront();
    await button(page, en["welcome.createAccount"]).click();
    await screen(page, en["list.title"]);
    await page.getByText(en["review.unassigned"], { exact: true }).waitFor();
    await inspect(page, "unassigned organizer");
    await button(page, en["account.myCode"]).click();
    const first = await accountCode(page);
    await button(page, en["nav.allElections"]).click();
    await screen(page, en["list.title"]);
    const skip = page.getByRole("link", { name: en["page.skip"] });
    assert.equal(
      await page.locator("a[href], button, input, textarea").first().getAttribute("id"),
      "skip",
    );
    await skip.focus();
    const box = await skip.boundingBox();
    assert(box && box.y >= 0 && box.width >= 44 && box.height >= 44);
    await page.keyboard.press("Enter");
    await screen(page, en["list.title"]);
    assert.equal(new URL(page.url()).hash, "");

    // A stale welcome page in the same session must reuse the first account.
    await tab.bringToFront();
    await button(tab, en["welcome.createAccount"]).click();
    await screen(tab, en["list.title"]);
    await button(tab, en["account.myCode"]).click();
    assert.equal(await accountCode(tab), first);
    await tab.close();
    await page.bringToFront();
    // Simulate expiration without a sign-out notification. Signing back
    // in must open a fresh dashboard, never replay the My code request.
    await page.context().clearCookies();
    await button(page, en["account.myCode"]).click();
    await button(page, en["session.signIn"]).click();
    await page.locator(".recover").waitFor({ state: "detached" });
    await screen(page, en["list.title"]);
    await page.getByText(en["review.unassigned"], { exact: true }).waitFor();
    assert.equal(await page.locator("code").count(), 0);
    assert.deepEqual(await (await page.request.get(origin + "/manage/session")).json(), {
      signedIn: true,
      google: false,
    });

    const other = await device();
    await other.setViewportSize({ width: 320, height: 740 });
    await other.goto(origin + "/register");
    await screen(other, en["welcome.voter.title"]);
    await inspect(other, "narrow account registration");
    assert.equal((await other.request.get(origin + "/manage/reference")).status(), 401);
    await button(other, en["welcome.createAccount"]).click();
    const second = await accountCode(other);
    assert.notEqual(first, second);
    await inspect(other, "narrow account code");
    await other.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await button(other, en["code.copy"]).click();
    await button(other, en["code.copied"]).waitFor();
    await other.locator("output", { hasText: en["status.copied"] }).waitFor({ state: "attached" });
    assert.equal(await other.evaluate(() => navigator.clipboard.readText()), second);

    await page.bringToFront();
    await button(page, en["account.myCode"]).click();
    assert.equal(await accountCode(page), first);
    await button(page, en["account.signOut"]).click();
    await screen(page, en["welcome.organizer.title"]);
    assert.equal((await page.request.get(origin + "/manage/reference")).status(), 401);
    assert.equal(await page.locator("code").count(), 0);
    assert.equal(await button(page, en["account.myCode"]).count(), 0);
    await button(page, en["welcome.signIn"]).click();
    await screen(page, en["list.title"]);
    await button(page, en["account.myCode"]).click();
    assert.equal(await accountCode(page), first);
    await other.reload();
    assert.equal(await accountCode(other), second);
    assigned = first;
    await signOutElsewhere(page, origin);
    assert(!requests.some((value) => value.includes(first) || value.includes(second)));
  } finally {
    // Chromium can leave a speculative connection open without a request.
    const closed = server[Symbol.asyncDispose]();
    server.closeAllConnections();
    await closed;
  }
}

async function google() {
  const { origin, server } = await startOrganizer(join(root, "social"), {
    port: 0,
    google: { clientId: "demo-client", clientSecret: "example-secret" },
  });
  try {
    const page = await device();
    const announced = (message: string) =>
      page.getByRole("alert").getByText(message, { exact: true }).waitFor({ state: "attached" });
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await page.route("**/manage/session", (route) => route.abort(), { times: 1 });
    await page.goto(origin);
    await screen(page, en["open.problem.title"]);
    await announced(en["error.connection"]);
    await inspect(page, "organizer connection failure");
    await button(page, en["session.retry"]).click();
    await screen(page, en["welcome.organizer.title"]);
    await button(page, en["welcome.google"]).waitFor();
    await inspect(page, "organizer with Google sign-in");
    await page.goto(
      origin + "/manage/auth/callback/google?error=access_denied&error_description=private-marker",
    );
    await announced(en["error.google-sign-in-failed"]);
    assert.equal(page.url(), origin + "/");
    assert(!(await page.locator("body").innerText()).includes("private-marker"));
    await page.route("**/manage/auth/sign-in/social", (route) =>
      route.fulfill({ json: { url: "https://untrusted.invalid/" } }),
    );
    await button(page, en["welcome.google"]).click();
    await announced(en["error.invalid-redirect"]);
    assert.equal(page.url(), origin + "/");
  } finally {
    // Chromium can leave a speculative connection open without a request.
    const closed = server[Symbol.asyncDispose]();
    server.closeAllConnections();
    await closed;
  }
}

try {
  await accounts();
  await google();
  assert.deepEqual(failures, []);
  console.log(
    "Organizer passkeys, account isolation, visible-window sign-out and Google redirect checks passed.",
  );
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
