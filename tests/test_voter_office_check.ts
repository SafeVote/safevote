// Exercise the connected rehearsal with two genuine successor approvals and
// a real signing device. The current fingerprints enter only via the local UI.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { electionService } from "../remote/format2/service.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { observerFixture, observerHandout } from "./observer-fixture.ts";

const payload = (name: string, buffer: Buffer) => ({
  name,
  buffer,
  mimeType: "application/octet-stream",
});

const folder = mkdtempSync(join(tmpdir(), "sv-voter-office-"));
const proposal = freshTestProposal();
const authorities = createTestAuthorities();
const roll = await openTestRoll(proposal, authorities);
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const { history, pins, primary, operators } = await provisionTestElection(
    roll.keys,
    authorities,
    proposal,
  );
  await roll.bind(pins.election);
  const now = Math.floor(Date.now() / 1000) * 1000;
  const stamp = new Date(now).toISOString().replace(".000Z", "Z");
  const first = observerFixture(pins, history, stamp);
  const next = observerFixture(pins, history, stamp);
  const successor = observerHandout(pins, next, first);
  const initial = successor.previous;
  assert(initial);
  const assignment = privateAssignment(pins, primary.handle, {
    history,
    credential: primary.credential,
  });
  const store = await openRecordingStore(join(folder, "recorder"), pins, history);
  try {
    const { voter } = electionService(store, async (note) => operators.witness(note));
    const site = await startVoterServer({ pins, voter, assets: voterAssets() });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(60000);
      const sent: string[] = [];
      page.on("request", (req) => {
        const u = new URL(req.url());
        if (u.protocol === "http:" || u.protocol === "https:") {
          assert.equal(u.origin, site.origin);
          if (u.pathname.startsWith("/api/")) sent.push(u.pathname);
        }
      });
      await page.clock.setFixedTime(new Date(now));
      assert((await page.goto(site.origin))?.ok());
      const phase = (name: string) => page.locator('main[data-phase="' + name + '"]').waitFor();
      const field = (id: string) => page.getByTestId(id);
      const dialog = page.getByRole("dialog");
      async function enter(id: string) {
        await field(id).focus();
        await page.keyboard.press("Enter");
      }
      async function open() {
        await phase("start");
        await field("assignment-code").fill(hash("sha256", assignment));
        await field("assignment").setInputFiles(payload("assignment.json", assignment));
        await dialog.waitFor();
      }
      // macOS WebKit uses Option-Tab to include native file controls when
      // the system setting for full keyboard access is off.
      const tab = process.platform === "darwin" && chosenEngine() === "webkit" ? "Alt+Tab" : "Tab";
      let checks = 0;
      async function evidence(digest: string, handout: Buffer, observer: Buffer) {
        checks++;
        await dialog.waitFor();
        const fingerprint = page.locator("#office-fingerprint");
        assert.equal(await fingerprint.inputValue(), "");
        assert(await fingerprint.evaluate((el) => el === document.activeElement));
        assert.equal(await page.locator("#office-time").isChecked(), false);
        await fingerprint.fill(digest);
        // Tab to each real input and supply the OS picker result there.
        // Continue with Space and Enter on the actual confirmation controls.
        for (const f of [payload("approval.json", handout), payload("checkpoint.svj", observer)]) {
          await page.keyboard.press(tab);
          const id = f.name === "approval.json" ? "office-handout" : "office-history";
          assert.equal(
            await page.evaluate(() => document.activeElement?.id),
            id,
            "Keyboard focus in check " + String(checks),
          );
          await page.locator("#" + id).setInputFiles(f);
        }
        await page.keyboard.press(tab);
        await page.keyboard.press("Space");
        await page.keyboard.press(tab);
        await page.keyboard.press("Enter");
        await dialog.waitFor({ state: "hidden" });
      }
      const enabled = page.locator("#enable-office");
      await enabled.focus();
      await page.keyboard.press("Space");
      await open();
      await page.keyboard.press("Escape");
      await phase("error");
      assert.match(await page.getByRole("alert").innerText(), /Signing is paused/);
      await enter("reset");
      await page.locator("#language-es").focus();
      await page.keyboard.press("Enter");
      await open();
      const withdrawn = dialog.getByRole("button", { name: /aprobación retirada/ });
      await withdrawn.focus();
      await page.keyboard.press("Enter");
      await phase("error");
      assert.match(await page.getByRole("alert").innerText(), /La firma está en pausa/);
      await enter("reset");
      await page.locator("#language-en").focus();
      await page.keyboard.press("Enter");
      await open();
      await evidence(successor.digest, initial.handout, first.bundle);
      await phase("error");
      assert.match(await page.getByRole("alert").innerText(), /Signing is paused/);
      await enter("reset");
      await page.clock.setFixedTime(new Date(now + 301000));
      await open();
      await evidence(initial.digest, initial.handout, first.bundle);
      await phase("error");
      assert.match(await page.getByRole("alert").innerText(), /Signing is paused/);
      await enter("reset");
      await page.clock.setFixedTime(new Date(now));
      await open();
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      await phase("start");
      assert.equal(await dialog.count(), 0);
      assert.equal(sent.filter((p) => p === "/api/cast").length, 0);
      await open();
      await evidence(initial.digest, initial.handout, first.bundle);
      await phase("choose");
      async function review() {
        await field("yes").focus();
        await page.keyboard.press("Space");
        await enter("review");
        await enter("prepare");
        await phase("sealed");
        await enter("proceed");
      }
      await review();
      await evidence(successor.digest, successor.handout, next.bundle);
      await phase("choose");
      assert.match(await page.getByRole("status").innerText(), /Review the ballot again/);
      assert.equal(await field("review").isEnabled(), false);
      await review();
      await evidence(successor.digest, successor.handout, next.bundle);
      await phase("sign");
      const downloaded = page.waitForEvent("download");
      await enter("request");
      await evidence(successor.digest, successor.handout, next.bundle);
      const bytes = readFileSync(await (await downloaded).path());
      await field("signature").setInputFiles(
        payload("signature.bin", Buffer.from(await roll.primary.sign(bytes))),
      );
      await evidence(successor.digest, successor.handout, next.bundle);
      await phase("recorded");
      assert.equal(sent.filter((p) => p === "/api/cast").length, 1);
      assert(sent.every((p) => p === "/api/cast" || p === "/api/head"));
      console.log(
        "Fresh office confirmation, rotation, withdrawal/cancellation and one recorded ballot:",
        chosenEngine(),
      );
    } finally {
      await site.close();
    }
  } finally {
    store.close();
  }
} finally {
  await browser.close();
  await roll.close();
  rmSync(folder, { recursive: true, force: true });
}
