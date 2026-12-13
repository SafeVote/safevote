import assert from "node:assert/strict";
import { join } from "node:path";
import type { TestAuthorities } from "../remote/format2/authorities.ts";
import type { TestRoll } from "../remote/format2/enrollment.ts";
import { createProposalSlot, type ProposalSlot } from "../remote/format2/proposal.ts";
import type { TestProposal } from "../remote/format2/setup.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { bindProposal, type ProposalBinding } from "../remote/organizer/proposal.ts";
import { startOrganizer } from "../remote/organizer/server.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { installRegistrationJSON, virtualPasskey } from "./virtual-passkey.ts";

async function register(page: Page, origin: string): Promise<string> {
  if (chosenEngine() === "webkit") await page.context().credentials.install();
  else await virtualPasskey(page);
  await page.goto(origin + "/register");
  if (
    chosenEngine() === "webkit" &&
    !(await page.evaluate(
      () =>
        typeof PublicKeyCredential !== "undefined" &&
        !!PublicKeyCredential.parseCreationOptionsFromJSON &&
        !!PublicKeyCredential.parseRequestOptionsFromJSON &&
        !!PublicKeyCredential.prototype.toJSON,
    ))
  )
    await installRegistrationJSON(page);
  await page.getByRole("button", { name: en["welcome.createAccount"], exact: true }).click();
  await page.getByRole("heading", { name: en["code.title"], exact: true }).waitFor();
  const reference = await page.locator("code").innerText();
  assert.match(reference, /^[A-Za-z0-9_-]{43}$/);
  return reference;
}

export async function approveScheduledRoll(
  folder: string,
  authorities: TestAuthorities,
): Promise<{ proposal: TestProposal; roll: TestRoll }> {
  const directory = join(folder, "scheduled-setup");
  let binding: ProposalBinding | undefined;
  const app = await startOrganizer(directory, {
    port: 0,
    propose: (issuer, reference) => binding?.propose(issuer, reference),
    review: (issuer, reference) => binding?.review(issuer, reference),
  });
  let slot: ProposalSlot | undefined;
  try {
    const approvals = openApprovalStore(join(directory, "approvals.sqlite"));
    try {
      const browser = await launchBrowser(process.env["CHROMIUM"]);
      let reference: string;
      try {
        const page = await browser.newPage({ locale: "en-US" });
        reference = await register(page, app.origin);
        slot = createProposalSlot(app.origin, reference, authorities);
        binding = bindProposal(slot, approvals, "scheduled", app.origin, reference);
        await page.goto(app.origin);
        const title = "Cedar County library vote";
        const question = "Should the library open on Sundays?";
        const schedule = { opens: 100, closes: 200, publicUntil: 300, archiveUntil: 400 };
        const times = Object.entries(schedule).map(
          ([field, seconds]) =>
            [field, new Date(seconds * 1000).toISOString().replace(".000Z", "Z")] as const,
        );
        const styles = ["west", "west", "east"];
        await page.getByTestId("field.proposal.title").fill(title);
        await page.getByTestId("field.proposal.question").fill(question);
        for (const [i, style] of styles.entries())
          await page.getByTestId("field.proposal.style/" + i).selectOption(style);
        await page.getByTestId("field.proposal.scheduled").check();
        for (const [key, time] of times) await page.getByTestId("field.proposal." + key).fill(time);
        await page.getByTestId("review.propose").click();
        const panel = page.getByTestId("review.panel");
        const approve = panel.getByRole("button", {
          name: en["review.approveSchedule"],
          exact: true,
        });
        await approve.waitFor();
        const pending = slot.pending();
        assert(pending);
        assert.equal(pending.proposal.ballotProfile, undefined);
        assert.deepEqual(pending.proposal.schedule, schedule);
        assert.deepEqual(
          pending.proposal.registrations.map((row) => row.style),
          styles,
        );
        assert.equal(await panel.locator("#review-title").innerText(), title);
        assert.equal(await panel.locator(".review-question").innerText(), question);
        assert.deepEqual(
          await panel.locator("time").allTextContents(),
          times.map(([, time]) => time),
        );
        assert.deepEqual(
          await panel.locator("ol code").allTextContents(),
          pending.proposal.registrations.map((row) => Buffer.from(row.handle).toString("hex")),
        );
        assert.deepEqual(await panel.locator("dl code").allTextContents(), [
          pending.scope.definition,
          pending.scope.roll,
          pending.scope.code,
        ]);
        assert.throws(() => binding?.approvedScope(), { message: "approval-required" });
        await approve.click();
        await panel.getByTestId("review.approved").waitFor();
        assert.deepEqual(binding.approvedScope(), pending.scope);
      } finally {
        await browser.close();
      }
      const pending = slot.pending();
      assert(pending);
      const approved = binding.approvedScope();
      return {
        proposal: pending.proposal,
        roll: await pending.enroll(approved, (scope, challenge) =>
          approvals.claimEnrollment("scheduled", reference, scope, challenge),
        ),
      };
    } finally {
      approvals.close();
    }
  } finally {
    try {
      await app.server[Symbol.asyncDispose]();
    } finally {
      await slot?.close();
    }
  }
}
