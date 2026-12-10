// Real organizer sessions and an independent voter origin. The composition
// root enrolls public keys. No origin has an HTTP signing endpoint.
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { stageReview } from "../remote/organizer/review.ts";
import { checkPage } from "./accessibility.ts";
import { startOrganizer, type Organizer } from "../remote/organizer/server.ts";
import type { ManageFormat2 } from "../remote/organizer/format2.ts";
import { assignedManagement } from "../remote/organizer/assignments.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { electionService } from "../remote/format2/service.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { Head, Pins } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { createProposalSlot } from "../remote/format2/proposal.ts";
import { bindProposal, type ProposalBinding } from "../remote/organizer/proposal.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { launchBrowser, launchChromium, type Page } from "./browser.ts";
import { fieldsOf, itemsOf, item, parse, textOf } from "./helpers.ts";
import { virtualPasskey } from "./virtual-passkey.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { withLostResponse, voteTwice, checkReceipts } from "./format2-browser-voter.ts";

// The browser profiles remain live across the restart. Close speculative
// connections too, so an idle socket cannot hold the old listener open.
async function stopPortal(admin: Organizer) {
  await new Promise<void>((resolve) => {
    admin.server.close(() => resolve());
    admin.server.closeAllConnections();
  });
}
async function register(page: Page, origin: string) {
  page.setDefaultTimeout(30000);
  await virtualPasskey(page);
  await page.goto(origin);
  await page.bringToFront();
  await page.getByRole("button", { name: "Create account with a passkey", exact: true }).click();
  await page.getByRole("heading", { name: "Your elections", exact: true }).waitFor();
  const reply = parse(await page.evaluate(async () => (await fetch("/manage/reference")).text()));
  return textOf(fieldsOf(reply)["reference"]);
}
async function manage(
  page: Page,
  action: "replace" | "finish",
  pins: Pins,
  expected: Head,
  status = 200,
) {
  const { size, root } = expected;
  const reply = await page.evaluate(
    async ({ action: operation, pins: context, head }) => {
      const res = await fetch("/manage/api/" + operation, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...context, head }),
      });
      return { status: res.status, text: await res.text() };
    },
    { action, pins, head: { size, root } },
  );
  const data = fieldsOf(parse(reply.text));
  assert.equal(reply.status, status, action + " " + String(data["error"]));
  if (status !== 200) assert.deepEqual(Object.keys(data), ["error"]);
  return data;
}
async function approval(page: Page, body: unknown, status: number, path = "/manage/approve") {
  const response = await page.evaluate(
    async ({ value, route }) => {
      const result = await fetch(route, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(value),
      });
      return { status: result.status, text: await result.text() };
    },
    { value: body, route: path },
  );
  assert.equal(response.status, status);
  const data = fieldsOf(parse(response.text));
  if (status !== 200) assert.deepEqual(Object.keys(data), ["error"]);
  return data;
}
export async function runOrigins(
  createStore: (pins: Pins, initial: Buffer) => Promise<RecordingStore>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "sv-origins-"));
  let grants: ManageFormat2 | undefined;
  let staged: ProposalBinding | undefined;
  const journal = join(dir, "review.sqlite");
  let approvals = openApprovalStore(journal);
  const start = (port: number) =>
    startOrganizer(dir, {
      port,
      review: (issuer, ref) => staged?.review(issuer, ref),
      propose: (issuer, ref) => staged?.propose(issuer, ref),
      format2: async (actor, action, reference) => grants?.(actor, action, reference),
    });
  let admin = await start(0);
  try {
    // The virtual passkey authenticator is available in Chromium. Exercise
    // the separate voter site with whichever engine this run selects.
    const organizers = await launchChromium(process.env["CHROMIUM"]);
    let closeRoll: (() => Promise<void>) | undefined;
    try {
      const registrar = await organizers.newPage();
      const operator = await organizers.newPage();
      const registerRef = await register(registrar, admin.origin);
      const closeRef = await register(operator, admin.origin);
      assert.notEqual(registerRef, closeRef);
      const authorities = createTestAuthorities();
      const slot = createProposalSlot(admin.origin, registerRef, authorities);
      closeRoll = () => slot.close();
      staged = bindProposal(slot, approvals, "town", admin.origin, registerRef);
      assert.throws(() => staged?.approvedScope(), /approval-required/);
      assert.equal(staged.propose("https://elsewhere.invalid", registerRef), undefined);
      const input = {
        title: "Willow Creek community vote",
        question: "Should the town extend weekend bus service?",
        styles: ["west", "east", "east"],
      };
      const route = "/manage/propose";
      await approval(operator, input, 403, route);
      for (const bad of [
        { ...input, title: "   " },
        { ...input, question: "a".repeat(257) },
        { ...input, question: "A\nB" },
        { ...input, styles: ["east", "west"] },
        { ...input, styles: ["east", "north", "west"] },
        { ...input, approved: true },
      ])
        await approval(registrar, bad, 400, route);
      assert.equal(slot.pending(), undefined);
      await registrar.setViewportSize({ width: 375, height: 810 });
      await registrar.bringToFront();
      await registrar.reload();
      await registrar.getByTestId("field.proposal.title").fill(input.title, { timeout: 10000 });
      await registrar.getByTestId("field.proposal.question").fill(input.question);
      await registrar.getByTestId("field.proposal.style/1").selectOption("east");
      await checkPage(registrar, "Create a Format 2 election");
      await registrar.getByTestId("review.propose").click();
      await registrar.getByTestId("review.approve").waitFor({ timeout: 15000 });
      const pending = slot.pending();
      assert(pending);
      const proposal = pending.proposal;
      assert.equal(proposal.title, input.title);
      assert.equal(proposal.question, input.question);
      assert.deepEqual(
        proposal.registrations.map(({ style }) => style),
        input.styles,
      );
      await approval(registrar, input, 200, route);
      await approval(registrar, { ...input, title: "Other ballot" }, 409, route);
      assert.throws(() => staged?.approvedScope(), /approval-required/);
      assert.equal(staged.review("https://elsewhere.invalid", registerRef), undefined);
      const hidden = await operator.evaluate(async () => (await fetch("/manage/review")).text());
      assert.deepEqual(parse(hidden), { review: null });
      await approval(operator, pending.scope, 403);
      await approval(registrar, { ...pending.scope, reference: registerRef }, 400);
      for (const field of ["definition", "roll", "code"]) {
        await approval(registrar, { ...pending.scope, [field]: "00".repeat(32) }, 409);
      }
      assert.throws(() => staged?.approvedScope(), /approval-required/);
      await registrar.setViewportSize({ width: 375, height: 810 });
      await registrar.reload();
      const panel = registrar.getByTestId("review.panel");
      await panel.waitFor({ timeout: 10000 });
      const shown = await panel.textContent();
      for (const field of [
        proposal.title,
        proposal.question,
        pending.scope.definition,
        pending.scope.roll,
        pending.scope.code,
        ...proposal.registrations.map(({ handle }) => Buffer.from(handle).toString("hex")),
      ])
        assert(shown?.includes(field), "missing public review field");
      assert(!shown?.includes(registerRef));
      await checkPage(registrar, "Organizer review");
      assert(await registrar.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await registrar
        .getByRole("button", { name: "Approve election and voter list", exact: true })
        .click();
      await registrar.getByTestId("review.approved").waitFor({ timeout: 10000 });
      assert.deepEqual(staged.approvedScope(), pending.scope);
      // Model a lost reply. The same account can repeat this approval, but a
      // new session on the same origin still cannot change the proposal.
      const again = await approval(registrar, pending.scope, 200);
      assert.equal(fieldsOf(again["review"])["approved"], true);
      const origin = admin.origin;
      await stopPortal(admin);
      approvals.close();
      approvals = openApprovalStore(journal);
      assert.throws(
        () =>
          stageReview(approvals, "town", origin, registerRef, {
            proposal: pending.proposal,
            scope: { ...pending.scope, roll: "00".repeat(32) },
          }),
        /approval-mismatch/,
      );
      staged = bindProposal(slot, approvals, "town", origin, registerRef);
      admin = await start(Number(new URL(origin).port));
      assert.equal(admin.origin, origin);
      await registrar.reload();
      await registrar.getByTestId("review.approved").waitFor({ timeout: 10000 });
      await checkPage(registrar, "Recovered approval");
      await approval(operator, pending.scope, 403);
      const roll = await pending.enroll(staged.approvedScope());
      closeRoll = async () => {
        await roll.close();
        await slot.close();
      };
      const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
      assert(election.history.includes(input.title) && election.history.includes(input.question));
      const { pins, operators } = election;
      await roll.bind(pins.election);
      const store = await createStore(pins, election.history);
      try {
        const service = electionService(store, async (note) => operators.witness(note));
        const initial = await store.head();
        await manage(registrar, "replace", pins, initial, 403);
        const binding = {
          issuer: admin.origin,
          pins,
          registrar: {
            reference: registerRef,
            port: {
              replace: (head: Head) =>
                service.registrar.replace(head, election.reissue, election.replacement.credential),
            },
          },
          operator: {
            reference: closeRef,
            port: { finish: (head: Head) => service.operator.finish(head, operators, "rehearsal") },
          },
        };
        assert.throws(
          () =>
            assignedManagement({
              ...binding,
              operator: { ...binding.operator, reference: registerRef },
            }),
          /invalid-assignment/,
        );
        grants = assignedManagement(binding);
        await manage(registrar, "finish", pins, initial, 403);
        await manage(operator, "replace", pins, initial, 403);
        await manage(operator, "finish", { ...pins, election: "00".repeat(32) }, initial, 409);
        const voters = await launchBrowser(process.env["CHROMIUM"]);
        try {
          const lost = withLostResponse(service.voter);
          const site = await startVoterServer({
            pins,
            voter: lost.port,
            assets: voterAssets(),
          });
          try {
            assert.notEqual(new URL(site.origin).hostname, new URL(admin.origin).hostname);
            const { head, trackers, receipts } = await voteTwice(
              voters,
              site.origin,
              {
                pins,
                question: input.question,
                history: election.history,
                handle: election.primary.handle,
                credential: election.primary.credential,
              },
              (message) => roll.primary.sign(message),
              async (expected) => {
                const result = await manage(registrar, "replace", pins, expected);
                assert.deepEqual(await manage(registrar, "replace", pins, expected), result);
                return {
                  history: Buffer.from(textOf(result["history"]), "base64"),
                  credential: election.replacement.credential,
                  sign: (message) => roll.replacement.sign(message),
                };
              },
              service.voter,
            );
            await lost.check();
            await manage(operator, "finish", pins, initial, 409);
            const result = await manage(operator, "finish", pins, head);
            assert.deepEqual(await manage(operator, "finish", pins, head), result);
            grants = undefined;
            await manage(operator, "finish", pins, head, 403);
            const tally = Buffer.from(textOf(result["tally"]), "base64");
            const verdict = runPublicVerifier(
              ".lake/build/bin/safevote",
              ["verify-disposition", "test", pins.definition, pins.election],
              tally,
              4096,
            );
            assert.equal(verdict.status, 0);
            const report = fieldsOf(parse(verdict.stdout.toString()));
            assert.equal(report["counted"], 1);
            const ballots = itemsOf(report["ballots"]);
            assert.equal(ballots.length, 2);
            assert.equal(trackers.length, 2);
            for (const [i, tracker] of trackers.entries()) {
              assert.deepEqual(item(ballots, i), {
                tracker,
                position: 7 + 2 * i,
                revision: i + 1,
                counted: i === 1,
              });
            }
            await checkReceipts(voters, pins, receipts, tally);
            console.log(
              "Independent origins: dashboard-created election and approval survived portal restart, two passkey accounts, file signing, lost-response recovery, approved reissue and two offline receipts matched native Lean.",
            );
          } finally {
            await site.close();
          }
        } finally {
          await voters.close();
        }
      } finally {
        store.close();
      }
    } finally {
      await Promise.all([organizers.close(), closeRoll?.()]);
    }
  } finally {
    await stopPortal(admin);
    approvals.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
