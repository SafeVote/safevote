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
import { rehearseOpenUnit } from "../remote/format2/open-unit.ts";
import { closeOpenElection } from "../remote/format2/operator.ts";
import { createProposalSlot, type ProposalSlot } from "../remote/format2/proposal.ts";
import {
  checkOpenRecording,
  proposeOpenRecording,
  type Pins,
} from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { rehearseOpenSum } from "../remote/format2/sum.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import type { OpenCountJob } from "../remote/organizer/open-count-port.ts";
import { bindProposal, type ProposalBinding } from "../remote/organizer/proposal.ts";
import { startOrganizer } from "../remote/organizer/server.ts";
import { createOpenCountJob, prepareOpenCount } from "../scripts/dev/open-count.ts";
import { openVoter } from "../scripts/dev/open-voter.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import type { SavedReceipt } from "../ui/receipt/saved.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { parse } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { openSumResponse } from "./open-sum-response.ts";
import { registerOrganizer } from "./organizer-registration.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";
import { cbor } from "./results-export-fixture.ts";

async function checkReceipt(page: Page, pins: Pins, record: Buffer, receipt: SavedReceipt) {
  const head = readCheckpoint(readNote(openCountPrefix(record).note).text);
  assert.equal(head.size, 17);
  await page.goto(new URL("../build/web/remote/offline.html", import.meta.url).href);
  await page.locator("#pin").fill(pins.definition);
  await page.locator("#code").fill(pins.election);
  await page.locator("#record").setInputFiles({
    name: "record.svu",
    mimeType: "application/octet-stream",
    buffer: record,
  });
  await page.locator("#receipt").setInputFiles({
    name: "receipt.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(receipt)),
  });
  await page.locator("#check").click();
  const verdict = page.locator('[data-status="counted"]');
  await verdict.waitFor({ timeout: 120000 });
  assert.deepEqual(await verdict.locator("code").allTextContents(), [
    receipt.tracker,
    Buffer.from(head.root).toString("hex"),
  ]);
  assert.deepEqual(await verdict.locator("strong").allTextContents(), [String(receipt.revision)]);
  assert.match(await verdict.innerText(), /\b17 entries\b/);
}

const directory = await mkdtemp(join(tmpdir(), "safevote-open-setup-page-"));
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
    const elections = new Set<string>();
    for (const turnout of [0, 1] as const) {
      const id = "open-setup-" + turnout;
      const authorities = createTestAuthorities(turnout ? { allowOpenTally: true } : {});
      job = undefined;
      slot = createProposalSlot(app.origin, account, authorities, undefined, undefined, {
        allowOpenTally: true,
      });
      binding = bindProposal(slot, approvals, id, app.origin, account);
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
      assert(!elections.has(scope.code));
      elections.add(scope.code);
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
        approvals.claimEnrollment(id, account, reviewed, challenge),
      );
      const { pins, history, primary, operators } = await provisionTestElection(
        roll.keys,
        authorities,
        proposal,
      );
      assert.deepEqual(pins, { definition: scope.definition, election: scope.code });
      await roll.bind(pins.election);
      let admitted = history;
      let receipt: SavedReceipt | undefined;
      if (turnout) {
        const device = roll.primary;
        const ballot = await openVoter(pins, history, primary, 1, (message) =>
          device.sign(message),
        );
        const proposed = await proposeOpenRecording(pins, history, ballot.packet);
        const note = await operators.witness(proposed.checkpoint);
        const recorded = await checkOpenRecording(pins, history, ballot.packet, Buffer.from(note));
        assert.deepEqual(
          [recorded.position, recorded.tracker, recorded.revision],
          [7, ballot.tracker, 1],
        );
        admitted = recorded.history;
        receipt = {
          pin: scope.definition,
          code: scope.code,
          tracker: ballot.tracker,
          revision: recorded.revision,
        };
      }
      const closed = await closeOpenElection(pins, admitted, operators);
      const tally = turnout ? await rehearseOpenSum(pins, closed) : undefined;
      const sums = await produceOpenSums(pins, closed, operators, (request) => {
        assert.equal(request.counted, turnout);
        if (tally) {
          assert.equal(request.canvassRoot, tally.canvassRoot);
          return openSumResponse(tally.statements.map((body) => ({ body })));
        }
        assert.deepEqual(request.contests, [{ id: "city", groups: [] }]);
        return cbor([["city", []]]);
      });
      const units = turnout ? [await rehearseOpenUnit(pins, closed, sums, authorities)] : [];
      const draft = openCountPacket(closed, sums, units);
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
        { timeout: 180000 },
      );
      await page.getByTestId("open-count.confirm").click();
      const reply = await finished;
      assert.equal(reply.status(), 200);
      const result = page.getByTestId("open-count.panel");
      await result.waitFor();
      assert.equal(await result.getByTestId("open-count.counted").innerText(), String(turnout));
      assert.deepEqual(await result.getByTestId("open-count.column").allTextContents(), [
        String(turnout),
        "0",
      ]);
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
        counted: turnout,
        contests: [{ id: "city", totals: [turnout, 0], writeIns: [] }],
      };
      assert.deepEqual(parse(await reply.text()), { report: expected });
      assert.deepEqual(prepareOpenCount(pins, bytes).report, expected);
      if (receipt) {
        const checker = await browser.newPage({ offline: true, locale: "en-US" });
        try {
          await checkReceipt(
            checker,
            { definition: scope.definition, election: scope.code },
            bytes,
            receipt,
          );
        } finally {
          await checker.close();
        }
      }
      await roll.close();
      roll = undefined;
      await slot.close();
      slot = undefined;
    }
    console.log(
      chosenEngine() +
        " approved two fresh elections, downloaded both verified counts and checked the voter's receipt offline against the one-vote record.",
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
