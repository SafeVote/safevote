// One organizer approves the election and its roll, then finishes the count under those same pins.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import type { TestRoll } from "../remote/format2/enrollment.ts";
import { openCountPacket } from "../remote/format2/open-operator.ts";
import { produceOpenSums } from "../remote/format2/open-sum.ts";
import { closeOpenElection } from "../remote/format2/operator.ts";
import { createProposalSlot, type ProposalSlot } from "../remote/format2/proposal.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import type { OpenCountJob } from "../remote/organizer/open-count-port.ts";
import { bindProposal, type ProposalBinding } from "../remote/organizer/proposal.ts";
import { startOrganizer } from "../remote/organizer/server.ts";
import { createOpenCountJob, prepareOpenCount } from "../scripts/dev/open-count.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { parse } from "./helpers.ts";
import { registerOrganizer } from "./organizer-registration.ts";
import { cbor } from "./results-export-fixture.ts";

const directory = await mkdtemp(join(tmpdir(), "safevote-open-setup-page-"));
const authorities = createTestAuthorities();
const approvals = openApprovalStore(join(directory, "approvals.sqlite"));
let reference: string | undefined;
let slot: ProposalSlot | undefined;
let binding: ProposalBinding | undefined;
let job: OpenCountJob | undefined;
let roll: TestRoll | undefined;
const app = await startOrganizer(directory, {
  port: 0,
  propose: (issuer, account) => binding?.propose(issuer, account),
  review: (issuer, account) => binding?.review(issuer, account),
  openCountJob: (issuer, account) =>
    issuer === app.origin && account === reference ? job : undefined,
});
try {
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    const page = await browser.newPage({ locale: "en-US" });
    reference = await registerOrganizer(page, app.origin);
    const account = reference;
    slot = createProposalSlot(app.origin, account, authorities, undefined, undefined, {
      allowOpenTally: true,
    });
    binding = bindProposal(slot, approvals, "open-setup", app.origin, account);
    await page.goto(app.origin);
    const title = "Cedar County library vote";
    const question = "Should the library open on Sundays?";
    await page.getByTestId("field.proposal.title").fill(title);
    await page.getByTestId("field.proposal.question").fill(question);
    const open = page.getByTestId("field.proposal.openTally");
    assert.equal(await open.isChecked(), false);
    await open.check();
    assert(await page.getByTestId("field.proposal.scheduled").isDisabled());
    await page.getByTestId("review.propose").click();
    const panel = page.getByTestId("review.panel");
    const method = panel.getByTestId("review.openTally");
    await method.waitFor();
    const pending = slot.pending();
    assert(pending);
    const { scope, proposal } = pending;
    assert.equal(proposal.tally, "open");
    assert.equal(proposal.schedule, undefined);
    assert.equal(proposal.ballotProfile, undefined);
    await page.reload();
    await method.waitFor();
    assert.equal(await panel.locator("#review-title").innerText(), title);
    assert.equal(await panel.locator(".review-question").innerText(), question);
    assert.deepEqual(await panel.locator("dl code").allTextContents(), [
      scope.definition,
      scope.roll,
      scope.code,
    ]);
    assert.throws(() => binding?.approvedScope(), { message: "approval-required" });
    await panel.getByRole("button", { name: en["review.approveOpen"], exact: true }).click();
    await panel.getByTestId("review.approved").waitFor();
    assert(await method.isVisible());
    const approved = binding.approvedScope();
    assert.deepEqual(approved, scope);

    roll = await pending.enroll(approved, (reviewed, challenge) =>
      approvals.claimEnrollment("open-setup", account, reviewed, challenge),
    );
    const { pins, history, operators } = await provisionTestElection(
      roll.keys,
      authorities,
      proposal,
    );
    assert.deepEqual(pins, { definition: scope.definition, election: scope.code });
    await roll.bind(pins.election);
    const closed = await closeOpenElection(pins, history, operators);
    const sums = await produceOpenSums(pins, closed, operators, (request) => {
      assert.equal(request.counted, 0);
      assert.deepEqual(request.contests, [{ id: "city", groups: [] }]);
      return cbor([["city", []]]);
    });
    const draft = openCountPacket(closed, sums, []);
    job = await createOpenCountJob(pins, draft, operators);
    await page.reload();
    await page.getByTestId("open-count.review").click();
    assert.equal(
      await page.getByTestId("open-count.pending-definition").innerText(),
      scope.definition,
    );
    assert.equal(await page.getByTestId("open-count.pending-election").innerText(), scope.code);
    assert.equal(
      await page.getByTestId("open-count.pending-digest").innerText(),
      hash("sha256", draft),
    );
    const finished = page.waitForResponse(
      (r) =>
        r.url() === app.origin + "/manage/open-count/finish" && r.request().method() === "POST",
    );
    await page.getByTestId("open-count.confirm").click();
    const reply = await finished;
    assert.equal(reply.status(), 200);
    const result = page.getByTestId("open-count.panel");
    await result.waitFor();
    assert.equal(await result.getByTestId("open-count.counted").innerText(), "0");
    assert.deepEqual(await result.getByTestId("open-count.column").allTextContents(), ["0", "0"]);
    const download = page.waitForEvent("download");
    await result.getByTestId("open-count.download").click();
    const file = await download;
    assert.equal(file.suggestedFilename(), "record.svu");
    const path = await file.path();
    assert(path);
    const bytes = await readFile(path);
    const expected = {
      ...pins,
      digest: hash("sha256", bytes),
      counted: 0,
      contests: [{ id: "city", totals: [0, 0], writeIns: [] }],
    };
    assert.deepEqual(parse(await reply.text()), { report: expected });
    assert.deepEqual(prepareOpenCount(pins, bytes).report, expected);
    console.log(
      chosenEngine() +
        " approved a fresh open election, closed it with zero turnout and verified the downloaded count under the approved pins.",
    );
  } finally {
    await browser.close();
  }
} finally {
  await app.server[Symbol.asyncDispose]();
  await roll?.close();
  await slot?.close();
  approvals.close();
  await rm(directory, { recursive: true, force: true });
}
