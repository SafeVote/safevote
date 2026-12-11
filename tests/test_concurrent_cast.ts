// Two separate voter profiles review the same opening. A second voter
// records while the first voter's signature is still on the signing device.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll, type TestRoll } from "../remote/format2/enrollment.ts";
import { electionService, type ElectionService } from "../remote/format2/service.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { fieldsOf, parse } from "./helpers.ts";

function upload(page: Page, id: string, buffer: Buffer) {
  return page
    .getByTestId(id)
    .setInputFiles({ name: id + ".bin", mimeType: "application/octet-stream", buffer });
}

async function race(
  origin: string,
  election: PublicElection,
  roll: TestRoll,
  voter: ElectionService["voter"],
) {
  const { pins, history } = election;
  const opening = await voter.head();
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    const first = await browser.newPage();
    const second = await browser.newPage();
    const calls: string[] = [];
    first.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/")) calls.push(path);
    });
    async function prepare(page: Page, device: "primary" | "second", choice: "yes" | "no") {
      const { handle, credential } = election[device];
      const bytes = privateAssignment(pins, handle, { history, credential });
      const code = createHash("sha256").update(bytes).digest("hex");
      async function open() {
        await page.getByTestId("assignment-code").fill(code);
        await upload(page, "assignment", bytes);
      }
      page.setDefaultTimeout(60000);
      await page.goto(origin);
      await open();
      await page.getByTestId(choice).check();
      await page.getByTestId("review").click();
      await page.getByTestId("prepare").click();
      const download = page.waitForEvent("download");
      await page.getByTestId("request").click();
      const request = readFileSync(await (await download).path());
      const signature = await roll[device].sign(request);
      return { open, submit: () => upload(page, "signature", signature) };
    }
    const delayed = await prepare(first, "primary", "yes");
    const winner = await prepare(second, "second", "no");
    await winner.submit();
    await second.getByTestId("receipt").waitFor();
    const recorded = await voter.head();
    assert.equal(recorded.size, opening.size + 1);

    async function stale(send: () => Promise<void>) {
      const [reply] = await Promise.all([first.waitForResponse(origin + "/api/cast"), send()]);
      assert.equal(reply.status(), 409);
      assert.deepEqual(parse(await reply.text()), { error: "stale-head" });
      await first.locator('main[data-phase="retry"]').waitFor();
      const body = reply.request().postData();
      assert(body);
      assert.deepEqual(fieldsOf(parse(body))["head"], { size: opening.size, root: opening.root });
      return body;
    }
    async function checkOccupied() {
      const [request] = await Promise.all([
        first.waitForRequest(origin + "/api/head"),
        first.getByTestId("check-recording").click(),
      ]);
      assert.equal(request.method(), "POST");
      assert(request.postData() === JSON.stringify(pins), "check must send only the public pins");
      await first
        .locator('main[data-phase="retry"] output')
        .filter({ hasText: "A different entry appears" })
        .waitFor();
      for (const id of [
        "prepare",
        "request",
        "signature",
        "tracker",
        "receipt",
        "admission-options",
      ]) {
        assert.equal(await first.getByTestId(id).count(), 0);
      }
    }

    const saved = await stale(delayed.submit);
    await checkOccupied();
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head"]);
    // A new session must recover the encrypted original without starting
    // over at the now-current head. Check it again before explicit retry.
    await first.reload();
    await delayed.open();
    await first.getByTestId("retry").waitFor();
    await checkOccupied();
    const replay = await stale(() => first.getByTestId("retry").click());
    assert(replay === saved, "retry changed the signed submission or expected head");
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head", "/api/head", "/api/cast"]);
    assert.deepEqual(await voter.head(), recorded);
  } finally {
    await browser.close();
  }
}

const proposal = freshTestProposal();
const authorities = createTestAuthorities();
const roll = await openTestRoll(proposal, authorities);
const dir = mkdtempSync(join(tmpdir(), "sv-concurrent-cast-"));
try {
  const election = await provisionTestElection(roll.keys, authorities, proposal);
  const { pins, operators } = election;
  await roll.bind(pins.election);
  const store = await openRecordingStore(join(dir, "recording.sqlite"), pins, election.history);
  try {
    const { voter } = electionService(store, async (note) => operators.witness(note));
    const site = await startVoterServer({ pins, voter, assets: voterAssets() });
    try {
      await race(site.origin, election, roll, voter);
    } finally {
      await site.close();
    }
  } finally {
    store.close();
  }
} finally {
  await roll.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  chosenEngine() +
    " verified an occupied first ballot position and retried only the original signed bytes after reload.",
);
