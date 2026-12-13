// Real organizer sessions and an independent voter origin. The composition
// root enrolls public keys. No origin has an HTTP signing endpoint.
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { stageReview } from "../remote/organizer/review.ts";
import { checkPage } from "./accessibility.ts";
import { startOrganizer, type Organizer } from "../remote/organizer/server.ts";
import type { ManageFormat2 } from "../remote/organizer/format2.ts";
import { bindLifecycle } from "../remote/organizer/lifecycle.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { electionService } from "../remote/format2/service.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import { frame, type Head, type Pins } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { createProposalSlot } from "../remote/format2/proposal.ts";
import { bindProposal, type ProposalBinding } from "../remote/organizer/proposal.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { launchBrowser, launchChromium, type Page } from "./browser.ts";
import { fieldsOf, itemsOf, item, parse, textOf } from "./helpers.ts";
import { virtualPasskey } from "./virtual-passkey.ts";
import { organizerCatalogues } from "../ui/i18n/organizer.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { withLostResponse, voteWithReplacement, checkReceipts } from "./format2-browser-voter.ts";

// The browser profiles remain live across the restart. Close speculative
// connections too, so an idle socket cannot hold the old listener open.
async function stopPortal(admin: Organizer) {
  await new Promise<void>((resolve) => {
    admin.server.close(() => resolve());
    admin.server.closeAllConnections();
  });
}
async function register(page: Page, origin: string, locale: keyof typeof organizerCatalogues) {
  page.setDefaultTimeout(30000);
  await virtualPasskey(page);
  await page.goto(origin);
  await page.bringToFront();
  await page
    .getByRole("button", {
      name: organizerCatalogues[locale]["welcome.createAccount"],
      exact: true,
    })
    .click();
  await page
    .getByRole("heading", { name: organizerCatalogues[locale]["list.title"], exact: true })
    .waitFor();
  const reply = parse(await page.evaluate(async () => (await fetch("/manage/reference")).text()));
  return textOf(fieldsOf(reply)["reference"]);
}
async function manage(
  page: Page,
  action: "replace" | "finish",
  pins: Pins,
  expected: Head,
  status = 200,
  condition?: string,
) {
  const { size, root } = expected;
  const reply = await page.evaluate(
    async ({ action: operation, pins: context, head, condition: match }) => {
      const res = await fetch("/manage/api/" + operation, {
        method: "POST",
        headers: { "content-type": "application/json", ...(match ? { "If-Match": match } : {}) },
        body: JSON.stringify({ ...context, head }),
      });
      return { status: res.status, text: await res.text() };
    },
    { action, pins, head: { size, root }, condition },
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
async function operationPhase(page: Page, phase: string) {
  const panel = page.locator('[data-testid="operation.panel"][data-phase="' + phase + '"]');
  await panel.waitFor({ timeout: 120000 });
  await checkPage(page, "organizer " + phase);
}
async function reviewAction(page: Page, expected: Head, pins: Pins, handle?: string) {
  await page.bringToFront();
  await page.setViewportSize({ width: 375, height: 810 });
  await page.reload();
  await operationPhase(page, "review");
  const panel = page.getByTestId("operation.panel");
  const contents = await panel.textContent();
  assert(contents?.includes(pins.definition) && contents.includes(pins.election));
  assert.equal(await page.getByTestId("operation.root").textContent(), expected.root);
  assert.equal(await page.getByTestId("operation.size").textContent(), String(expected.size));
  if (handle) {
    assert.equal(await page.getByTestId("operation.target").textContent(), handle);
    assert.match(
      (await page.getByTestId("operation.replacement").textContent()) ?? "",
      /^[a-f0-9]{64}$/,
    );
  } else {
    assert.equal(await page.getByTestId("operation.target").count(), 0);
    assert.equal(await page.getByTestId("operation.replacement").count(), 0);
  }
  await page.getByTestId("operation.review").click();
  await page.getByTestId("operation.cancel").click();
  await operationPhase(page, "review");
  await page.getByTestId("operation.review").click();
  await operationPhase(page, "confirm");
}
async function scheduleRefusal(page: Page, code: "still-open" | "outside-window") {
  await page.getByTestId("operation.confirm").press("Enter");
  await operationPhase(page, code);
  const lang = await page.locator("html").getAttribute("lang");
  assert(lang === "es" || lang === "en");
  const words = organizerCatalogues[lang];
  const problem = page.getByRole("heading", { name: words[`operation.${code}`], exact: true });
  assert(await problem.evaluate((el) => el === document.activeElement));
  assert.equal(await page.getByTestId("operation.confirm").count(), 0);
  assert.equal(await page.getByTestId("operation.download").count(), 0);
  await page.keyboard.press("Tab");
  const refresh = page.getByRole("button", { name: words["operation.refresh"], exact: true });
  assert(await refresh.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  await operationPhase(page, "review");
  await page.getByTestId("operation.review").click();
  await operationPhase(page, "confirm");
}
async function confirmAction(page: Page) {
  await page.getByTestId("operation.confirm").click();
  await operationPhase(page, "done");
  const download = page.waitForEvent("download");
  await page.getByTestId("operation.download").click();
  return readFileSync(await (await download).path());
}
type CreateStore = (pins: Pins, initial: Buffer) => Promise<RecordingStore>;

export async function runOrigins(createStore: CreateStore): Promise<void> {
  // Separate elections ensure the two orders never fork one signed history.
  await journey(createStore, false);
  await journey(createStore, true);
}

async function journey(createStore: CreateStore, voteBeforeReplacement: boolean) {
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
      const locale = voteBeforeReplacement ? "es" : "en";
      const words = organizerCatalogues[locale];
      const registrar = await organizers.newPage({ locale });
      const operator = await organizers.newPage({ locale });
      const registerRef = await register(registrar, admin.origin, locale);
      const closeRef = await register(operator, admin.origin, locale);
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
      await registrar.getByRole("button", { name: words["review.approve"], exact: true }).click();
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
      const roll = await pending.enroll(staged.approvedScope(), (scope, challenge) =>
        approvals.claimEnrollment("town", registerRef, scope, challenge),
      );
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
        // Inject the two clock decisions at the service boundary. The real
        // management routes, browser host and confirmation flow handle them.
        let timing: "still-open" | "outside-window" | undefined;
        const binding = {
          issuer: admin.origin,
          pins,
          title: input.title,
          question: input.question,
          head: service.voter.head,
          registrar: {
            reference: registerRef,
            body: election.reissue,
            credential: election.replacement.credential,
            async replace(...args: Parameters<typeof service.registrar.replace>) {
              if (timing === "outside-window") throw Error(timing);
              return service.registrar.replace(...args);
            },
          },
          operator: {
            reference: closeRef,
            async finish(head: Head) {
              if (timing === "still-open") throw Error(timing);
              return service.operator.finish(head, operators, "rehearsal");
            },
          },
        };
        await assert.rejects(
          bindLifecycle({ ...binding, operator: { ...binding.operator, reference: registerRef } }),
          /invalid-assignment/,
        );
        grants = await bindLifecycle(binding);
        await manage(registrar, "replace", pins, initial, 409);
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
            // The replacement keeps the original handle but uses a different
            // signing key. Exercise both directions with the browser's bytes.
            assert(election.primary.handle.equals(election.replacement.handle));
            assert(!roll.primary.publicKey.equals(roll.replacement.publicKey));
            assert(!election.primary.handle.equals(election.second.handle));
            const refused = { message: "Invalid test signing input" };
            const { head, trackers, receipts, admissions } = await voteWithReplacement(
              voters,
              site.origin,
              {
                pins,
                question: input.question,
                history: election.history,
                handle: election.primary.handle,
                credential: election.primary.credential,
              },
              voteBeforeReplacement
                ? async (message) => {
                    await assert.rejects(roll.second.sign(message), refused);
                    await assert.rejects(roll.replacement.sign(message), refused);
                    return roll.primary.sign(message);
                  }
                : undefined,
              async (expected) => {
                await reviewAction(
                  registrar,
                  expected,
                  pins,
                  election.primary.handle.toString("hex"),
                );
                const target = election.primary.handle.toString("hex");
                const replacement = await registrar
                  .getByTestId("operation.replacement")
                  .textContent();
                assert(replacement);
                const condition = '"' + target + "." + replacement + '.void-earlier"';
                await manage(
                  registrar,
                  "replace",
                  pins,
                  expected,
                  409,
                  '"' + target + "." + "00".repeat(32) + '.void-earlier"',
                );
                await manage(
                  registrar,
                  "replace",
                  pins,
                  expected,
                  409,
                  '"' + "00".repeat(32) + "." + replacement + '.void-earlier"',
                );
                if (!voteBeforeReplacement) {
                  timing = "outside-window";
                  await scheduleRefusal(registrar, timing);
                  timing = undefined;
                  // A lost success is different. Commit the replacement and drop
                  // its reply. The voter can check the record or retry the same ballot.
                  let committed = 0;
                  await registrar.route(
                    "**/manage/api/replace",
                    async (request) => {
                      committed = (await request.fetch()).status();
                      await request.abort();
                    },
                    { times: 1 },
                  );
                  await registrar.getByTestId("operation.confirm").click();
                  await operationPhase(registrar, "uncertain");
                  assert.equal(committed, 200);
                  assert.equal(await registrar.getByTestId("operation.refresh").count(), 0);
                  assert.equal(await registrar.getByTestId("operation.download").count(), 0);
                }
                const history = await confirmAction(registrar);
                const repeated = await manage(registrar, "replace", pins, expected, 200, condition);
                assert.deepEqual(Buffer.from(textOf(repeated["history"]), "base64"), history);
                await manage(
                  registrar,
                  "replace",
                  pins,
                  { ...expected, root: "aa".repeat(32) },
                  409,
                  condition,
                );
                const changed = await store.head();
                assert.deepEqual(changed.history, history);
                // Leave the operator looking at this exact head while the
                // replacement ballot arrives on a separate browser origin.
                await reviewAction(operator, changed, pins);
                return {
                  history,
                  credential: election.replacement.credential,
                  async sign(message) {
                    await assert.rejects(roll.primary.sign(message), refused);
                    return roll.replacement.sign(message);
                  },
                };
              },
              service.voter,
            );
            await lost.check(trackers);
            await manage(operator, "finish", pins, initial, 409);
            await operator.getByTestId("operation.confirm").click();
            await operationPhase(operator, "stale");
            assert.equal(await operator.getByTestId("operation.confirm").count(), 0);
            await operator.getByTestId("operation.refresh").click();
            await operationPhase(operator, "review");
            assert.equal(await operator.getByTestId("operation.root").textContent(), head.root);
            await operator.getByTestId("operation.review").click();
            if (!voteBeforeReplacement) {
              timing = "still-open";
              await scheduleRefusal(operator, timing);
              timing = undefined;
            }
            const tally = await confirmAction(operator);
            const replay = await manage(operator, "finish", pins, head);
            assert.deepEqual(Buffer.from(textOf(replay["tally"]), "base64"), tally);
            grants = undefined;
            await manage(operator, "finish", pins, head, 403);
            const verdict = runPublicVerifier(
              ".lake/build/bin/safevote",
              ["verify-disposition", "test", pins.definition, pins.election],
              tally,
              4096,
            );
            assert.equal(verdict.status, 0);
            const report = fieldsOf(parse(verdict.stdout.toString()));
            assert.equal(report["counted"], 1);
            const contest = fieldsOf(item(itemsOf(report["contests"]), 0));
            const group = fieldsOf(item(itemsOf(contest["groups"]), 0));
            const totals = itemsOf(group["totals"]);
            assert.deepEqual(totals, [0, 1]);
            assert.equal(
              await operator.getByTestId("operation.total").textContent(),
              String(report["counted"]),
            );
            for (const [i, total] of totals.entries())
              assert.equal(
                await operator.getByTestId("operation.column/" + (i + 1)).textContent(),
                String(total),
              );
            const completed = operator.getByTestId("operation.panel");
            await completed
              .getByRole("heading", { name: words["operation.done.finish"], exact: true })
              .waitFor();
            assert.deepEqual(await completed.locator("bdi").allTextContents(), [
              input.title,
              input.question,
            ]);
            const ballots = itemsOf(report["ballots"]);
            assert.equal(ballots.length, voteBeforeReplacement ? 2 : 1);
            assert.equal(trackers.length, ballots.length);
            for (const [i, tracker] of trackers.entries()) {
              assert.deepEqual(item(ballots, i), {
                tracker,
                position: voteBeforeReplacement ? 7 + 2 * i : 8,
                revision: i + 1,
                counted: i === ballots.length - 1,
              });
              // Use the saved SVA1 and on-screen position with the ordinary receipt
              // and the organizer's downloaded final SVT1. Supply the setup pins.
              const { history, position } = item(admissions, i);
              const receipt = fieldsOf(parse(item(receipts, i).toString()));
              const selector = Buffer.alloc(40);
              selector.writeUInt32BE(position);
              Buffer.from(textOf(receipt["tracker"]), "hex").copy(selector, 4);
              const revision = receipt["revision"];
              assert(typeof revision === "number");
              selector.writeUInt32BE(revision, 36);
              const dispute = runPublicVerifier(
                ".lake/build/bin/safevote",
                ["verify-admission-dispute", "test", pins.definition, pins.election],
                Buffer.concat([selector, frame(history), tally]),
                4096,
              );
              assert.equal(dispute.status, 0, dispute.stdout.toString());
              assert.deepEqual(parse(dispute.stdout.toString()), {
                definitionPin: pins.definition,
                electionCode: pins.election,
                history: "consistent",
                ballot: i === ballots.length - 1 ? "counted" : "excluded",
              });
            }
            await checkReceipts(
              voters,
              pins,
              receipts,
              tally,
              voteBeforeReplacement ? ["excluded", "counted"] : ["counted"],
            );
            console.log(
              "Independent origins: key replaced " +
                (voteBeforeReplacement ? "after" : "before") +
                " the first vote, history checks and exact retries after lost replies, stale close refusal, displayed totals and offline receipts matched native Lean.",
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

// The accessibility journey needs no database server. PostgreSQL exercises
// the same journey through the exported entry point in its own test.
if (import.meta.main) {
  const { openRecordingStore } = await import("../remote/format2/store.ts");
  const directory = mkdtempSync(join(tmpdir(), "sv-origins-store-"));
  try {
    await runOrigins((pins, initial) =>
      openRecordingStore(join(directory, pins.election + ".sqlite"), pins, initial),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
