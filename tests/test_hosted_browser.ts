// Fresh, isolated browser profiles, virtual user-verifying CTAP2 authenticators,
// actual Better Auth server verification, and real encrypted ballot signing.
import assert from "node:assert/strict";
import { checkPage } from "./accessibility.ts";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startOrganizer } from "../remote/organizer/server.ts";
import { serve } from "../remote/server.ts";
import { read } from "../remote/shared.ts";
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || "playwright-core");
const root = mkdtempSync(join(tmpdir(), "sv-hosted-"));
let admin, guarded, vote, browser;
const failures = [];
const shot = async (page, name) => {
  if (process.env.SV_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.SV_SCREENSHOTS, name + ".png"),
      fullPage: true,
    });
};
const button = (page, name) => page.getByRole("button", { name, exact: true }).click();
const heading = (page, name) => page.getByRole("heading", { name, exact: true }).waitFor();
async function device(prf = true) {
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
let page;
try {
  admin = await startOrganizer(join(root, "organizer"), { port: 0 });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM, headless: true });
  page = await device();
  const a = page;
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
  page = person;
  const secrets = [];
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
  page = a;
  await button(a, "Refresh list");
  await a.getByText("Enrolled", { exact: true }).first().waitFor();
  await a.getByRole("button", { name: "Review and lock list" }).waitFor();
  await shot(a, "roster");
  await checkPage(a, "voter list");
  // An account-restricted invitation cannot be redeemed by the organizer or
  // opened anonymously. The private account reference stays out of the roll.
  const member = await device();
  page = member;
  await member.setViewportSize({ width: 320, height: 740 });
  await member.goto(admin.origin + "/register");
  await heading(member, "Get your account code.");
  await checkPage(member, "voter sign-up");
  await button(member, "Create account with a passkey");
  await heading(member, "Your account code");
  await checkPage(member, "account reference");
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert(await fits(member));
  const reference = await member.locator("code").innerText();
  assert.match(reference, /^[A-Za-z0-9_-]{43}$/);
  assert(await fits(member));
  page = a;
  await a.getByLabel("Voter label").fill("Member 17");
  await a.getByLabel(/Voter’s account code/).fill(reference);
  await button(a, "Create invitation");
  const restricted = await a.getByLabel("One-time invitation").inputValue();
  assert(restricted.startsWith(admin.origin + "/#member="));
  const token = restricted.split("=")[1];
  const preview = (page, path) =>
    page.evaluate(
      async ([path, token]) =>
        (
          await fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          })
        ).status,
      [path, token],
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
  assert.deepEqual(read(bundleFile).roll, [read(keyFile)[1]]);
  assert(!readFileSync(bundleFile, "utf8").includes("Member 42"));
  assert(!readFileSync(bundleFile, "utf8").includes(reference));
  await button(a, "Sign out");
  await heading(a, "Run a vote people can check.");
  await button(a, "Sign in with a passkey");
  await a.getByText("Maple Street library", { exact: true }).waitFor();
  const run = join(root, "election"),
    cli = (digest) =>
      JSON.parse(
        execFileSync(process.execPath, ["remote/cli.ts", "from-frozen", run, bundleFile, digest], {
          stdio: "pipe",
          encoding: "utf8",
        }),
      );
  assert.throws(() => cli("00".repeat(32)), /invalid-frozen-roll/);
  const { pin } = cli(digest);
  vote = await serve(join(run, "intake"), {
    port: 0,
    clock: () => read(bundleFile).spec.start + 15,
    organizerUrl: admin.origin,
  });
  const ballot = vote.origin.replace("127.0.0.1", "localhost") + "/#pin=" + pin;
  const fallback = await device(false);
  page = fallback;
  await fallback.goto(ballot);
  await fallback.setInputFiles("#key", keyFile);
  await fallback.fill("#pass", pass);
  await button(fallback, "Open ballot");
  await button(fallback, "Save with a passkey");
  await fallback.locator("#error:not(:empty)").waitFor();
  await checkPage(fallback, "unsupported passkey");
  assert.equal(await fallback.evaluate((pin) => SafeVoteVault.has(pin), pin), false);
  await button(fallback, "Skip for now");
  await fallback.getByLabel("Yes", { exact: true }).waitFor();
  await fallback.context().close();
  page = person;
  await person.goto("about:blank");
  await person.goto(ballot);
  await person.setInputFiles("#key", keyFile);
  await person.fill("#pass", pass);
  await button(person, "Open ballot");
  await button(person, "Save with a passkey");
  await person.getByLabel("Yes", { exact: true }).waitFor();
  await person.goto("about:blank");
  await person.goto(ballot);
  await button(person, "Use passkey");
  await person.getByLabel("Yes", { exact: true }).check();
  await button(person, "Review ballot");
  await button(person, "Cast ballot");
  await heading(person, "Ballot received");
  assert.deepEqual(secrets, []);
  await person.goto("about:blank");
  await person.goto(ballot);
  // A tampered local copy must fail authenticated decryption.
  await person.evaluate(
    (pin) =>
      new Promise<void>((resolve, reject) => {
        const db = indexedDB.open("safevote.device", 1);
        db.onsuccess = () => {
          const tx = db.result.transaction("keys", "readwrite"),
            store = tx.objectStore("keys");
          const req = store.get(pin);
          req.onsuccess = () => {
            const record = req.result;
            new Uint8Array(record.box.wrapped)[0] ^= 1;
            store.put(record, pin);
          };
          tx.oncomplete = () => {
            db.result.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
        db.onerror = () => reject(db.error);
      }),
    pin,
  );
  await button(person, "Use passkey");
  await person.getByText("That passkey does not match", { exact: false }).waitFor();
  await person.getByText("Manage this device", { exact: true }).click();
  await checkPage(person, "saved key removal");
  person.once("dialog", (d) => d.accept());
  await button(person, "Remove saved key");
  await person.locator("#key").waitFor();
  assert.equal(await person.evaluate((pin) => SafeVoteVault.has(pin), pin), false);
  await signedRehearsal();
  assert.deepEqual(failures, []);
  console.log(
    "Organizer passkey registration and login, invitation, voting key setup, frozen handoff, PRF save/unlock, cast and removal passed.",
  );
} catch (err) {
  if (page) {
    console.error((await page.locator("body").innerText()).slice(0, 450));
    await shot(page, "failure");
  }
  throw err;
} finally {
  await browser?.close();
  for (const service of [admin, guarded, vote])
    if (service) await new Promise((resolve) => service.server.close(resolve));
  rmSync(root, { recursive: true, force: true });
}

async function signedRehearsal() {
  const local = (name: string) => join(root, name);
  const offline = (...args: string[]) =>
    execFileSync(process.execPath, [join(process.cwd(), "remote/control/roster-cli.ts"), ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
  offline("keygen", "issuer");
  offline("keygen", "reviewer");
  offline("policy", "D1", "B2", "issuer.pub", "reviewer.pub", "policy");
  guarded = await startOrganizer(local("guarded"), { port: 0, policy: read(local("policy")) });
  const organizer = await device(),
    member = await device();
  const download = async (name: string, file: string) => {
    const [download] = await Promise.all([
      organizer.waitForEvent("download"),
      button(organizer, name),
    ]);
    await download.saveAs(local(file));
  };
  page = member;
  await member.goto(guarded.origin + "/register");
  await button(member, "Create account with a passkey");
  await heading(member, "Your account code");
  const accountCode = await member.locator("code").innerText();
  const id = "53".repeat(16);
  writeFileSync(
    local("source"),
    JSON.stringify([{ id, accountCode, district: "D1", style: "B2" }]),
  );
  page = organizer;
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
  const signed = read(local("roster.json"));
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
  const probe = (client, path: string, data: unknown) =>
    client.evaluate(
      async ([path, data]) => {
        const result = await fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        return { status: result.status, body: await result.json() };
      },
      [path, data],
    );
  const token = link.split("=")[1];
  assert.equal((await probe(organizer, "/manage/join/preview", { token })).status, 400);
  assert.equal((await probe(member, "/join/preview", { token })).status, 401);
  page = member;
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
  page = organizer;
  await button(organizer, "Refresh list");
  await button(organizer, "Review and lock list");
  await heading(organizer, "Independent review");
  await checkPage(organizer, "independent roster review");
  await download("Download review packet", "review");
  const packet = read(local("review"));
  assert.equal(
    (await probe(organizer, "/manage/freeze", { id: packet.request.id, revision: packet.revision }))
      .body.error,
    "approval-required",
  );
  const inspected = JSON.parse(offline("inspect", "policy", "roster.json", "review"));
  assert.deepEqual(inspected.voterIds, [id]);
  offline(
    "approve",
    "policy",
    "roster.json",
    "review",
    inspected.reviewDigest,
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
  const released = read(local("approved"));
  assert.deepEqual(released.roll, [read(local("guarded-key"))[1]]);
  for (const value of [accountCode, id, signed.signature, token])
    assert(!JSON.stringify(released).includes(value));
  console.log(
    "Signed roster import, restricted enrollment, independent approval and verified package passed.",
  );
}
