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
  await checkPage(a, "organizer sign-in");
  await shot(a, "sign-in");
  await button(a, "Create account with a passkey");
  await heading(a, "Your elections");
  await button(a, "Create election");
  await a.getByLabel("Election name").fill("Maple Street library");
  await a.getByLabel("Question or office").fill("Open on Sundays?");
  await a.getByLabel("Choices, one per line").fill("Yes\nNo");
  await shot(a, "create");
  await checkPage(a, "election editor");
  await button(a, "Review election");
  await button(a, "Create election");
  await a.getByLabel("Voter label").fill("Member 42");
  await button(a, "Create invitation");
  const link = await a.getByLabel("One-time invitation").inputValue();
  assert(link.startsWith(admin.origin + "/#join="));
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
  await person.getByLabel("Passphrase, at least 12 characters").fill(pass);
  await person.getByLabel("Repeat passphrase").fill(pass);
  await button(person, "Create voting key");
  const [backup] = await Promise.all([
    person.waitForEvent("download"),
    button(person, "Download encrypted key"),
  ]);
  const keyFile = join(root, "voter.json");
  await backup.saveAs(keyFile);
  await person.getByRole("checkbox").check();
  await button(person, "Finish enrollment");
  await heading(person, "You’re on the voter list");
  assert.deepEqual(secrets, []);
  current = a;
  await button(a, "Refresh list");
  await a.getByText("Enrolled", { exact: true }).first().waitFor();
  await a.getByRole("button", { name: "Review and lock list" }).waitFor();
  await shot(a, "roster");
  await checkPage(a, "voter list");
  // An account-restricted invitation cannot be redeemed by the organizer or
  // opened anonymously. The private account reference stays out of the roll.
  const member = await device();
  current = member;
  await member.setViewportSize({ width: 320, height: 740 });
  await member.goto(admin.origin + "/register");
  await heading(member, "Get your account code.");
  await checkPage(member, "voter sign-up");
  await button(member, "Create account with a passkey");
  await heading(member, "Your account code");
  await checkPage(member, "account reference");
  assert(await fits(member));
  const reference = await member.locator("code").innerText();
  assert.match(reference, /^[A-Za-z0-9_-]{43}$/);
  assert(await fits(member));
  current = a;
  await a.getByLabel("Voter label").fill("Member 17");
  await a.getByLabel(/Voter’s account code/).fill(reference);
  await button(a, "Create invitation");
  const restricted = await a.getByLabel("One-time invitation").inputValue();
  assert(restricted.startsWith(admin.origin + "/#member="));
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
  await member.goto("about:blank");
  await member.goto(restricted);
  await heading(member, "Make your voting key");
  await checkPage(member, "invitation and key setup");
  assert(await fits(member));
  await member.getByLabel("Passphrase, at least 12 characters").fill(pass);
  await member.getByLabel("Repeat passphrase").fill(pass);
  await button(member, "Create voting key");
  await Promise.all([member.waitForEvent("download"), button(member, "Download encrypted key")]);
  await member.getByRole("checkbox").check();
  await button(member, "Finish enrollment");
  await heading(member, "You’re on the voter list");
  await button(a, "Refresh list");
  await a
    .locator(".seat")
    .filter({ hasText: "Member 17" })
    .getByText("Enrolled", { exact: true })
    .waitFor();
  await a.setViewportSize({ width: 320, height: 740 });
  assert(await fits(a));
  a.once("dialog", (d) => d.accept());
  await a
    .locator(".seat")
    .filter({ hasText: "Member 17" })
    .getByRole("button", { name: "Withdraw" })
    .click();
  await a
    .locator(".seat")
    .filter({ hasText: "Member 17" })
    .getByText("Withdrawn", { exact: true })
    .waitFor();
  assert.equal(await preview(member, "/manage/join/preview"), 400);
  await a.setViewportSize({ width: 1190, height: 850 });
  await button(a, "Review and lock list");
  await checkPage(a, "roster review");
  await button(a, "Lock voter list");
  const digest = await a.locator("code").innerText();
  const [bundle] = await Promise.all([
    a.waitForEvent("download"),
    button(a, "Download election package"),
  ]);
  const bundleFile = join(root, "package.json");
  await bundle.saveAs(bundleFile);
  const { roll, spec } = fieldsOf(read(bundleFile));
  assert.deepEqual(roll, [credentialFileOf(read(keyFile))[1]]);
  assert(!readFileSync(bundleFile, "utf8").includes("Member 42"));
  assert(!readFileSync(bundleFile, "utf8").includes(reference));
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
  await organizer.getByLabel("Signed voter list").waitFor();
  assert.equal(await organizer.getByLabel("Voter label").count(), 0);
  await checkPage(organizer, "signed roster import");
  await download("Download roster request", "request");
  offline("issue", "policy", "request", "source", "issuer.pem", "roster.json");
  const signed = fieldsOf(read(local("roster.json")));
  assert(!JSON.stringify(signed).includes(accountCode));
  const upload = organizer.getByLabel("Signed voter list");
  await upload.setInputFiles({
    name: "forged.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...signed, signature: "A".repeat(86) })),
  });
  await button(organizer, "Import signed list");
  await organizer.getByText(/wasn’t signed by the expected roster issuer/).waitFor();
  await upload.setInputFiles(local("roster.json"));
  await button(organizer, "Import signed list");
  await heading(organizer, "Still to invite");
  await organizer.setViewportSize({ width: 320, height: 740 });
  await checkPage(organizer, "signed roster invitation");
  await shot(organizer, "signed-roster-mobile");
  await button(organizer, "Create invitation");
  const link = await organizer.getByLabel("One-time invitation").inputValue();
  assert(link.startsWith(guarded.origin + "/#member="));
  const token = item(link.split("="), 1);
  assert.equal((await probe(organizer, "/manage/join/preview", { token })).status, 400);
  assert.equal((await probe(member, "/join/preview", { token })).status, 401);
  current = member;
  await member.goto(link);
  await heading(member, "Make your voting key");
  const passphrase = "a synthetic exercise only";
  await member.getByLabel("Passphrase, at least 12 characters").fill(passphrase);
  await member.getByLabel("Repeat passphrase").fill(passphrase);
  await button(member, "Create voting key");
  const [backup] = await Promise.all([
    member.waitForEvent("download"),
    button(member, "Download encrypted key"),
  ]);
  await backup.saveAs(local("guarded-key"));
  await member.getByRole("checkbox").check();
  await button(member, "Finish enrollment");
  await heading(member, "You’re on the voter list");
  current = organizer;
  await button(organizer, "Refresh list");
  await button(organizer, "Review and lock list");
  await heading(organizer, "Independent review");
  await checkPage(organizer, "independent roster review");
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
  await organizer.getByLabel("Reviewer’s approval").setInputFiles(local("approval.json"));
  await button(organizer, "Lock voter list");
  await heading(organizer, "Ready for the election team");
  await checkPage(organizer, "approved election package");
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
  console.log(
    "Signed roster import, restricted enrollment, independent approval and verified package passed.",
  );
}
