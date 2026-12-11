// Two browser profiles review the same opening. One casts while the other
// still holds a signature. Use fresh elections for distinct voters and for
// two different choices signed by one voter at the same revision.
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

// Compare the encrypted row across resets without exporting it from the page.
async function savedDigest(page: Page) {
  return page.evaluate(async () => {
    const encrypted = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      const request = indexedDB.open("safevote.format2.retry");
      request.addEventListener("error", () => reject(Error("retry store unavailable")));
      request.addEventListener("success", () => {
        const db = request.result;
        const read = db.transaction("pending", "readonly").objectStore("pending").getAll();
        db.close();
        read.addEventListener("error", () => reject(Error("cannot read retry store")));
        read.addEventListener("success", () => {
          const bytes: unknown = read.result[0];
          if (read.result.length !== 1 || !(bytes instanceof Uint8Array))
            reject(Error("expected one encrypted retry"));
          else resolve(new Uint8Array(bytes));
        });
      });
    });
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encrypted)));
  });
}

type Device = "primary" | "second";

async function race(
  origin: string,
  election: PublicElection,
  roll: TestRoll,
  voter: ElectionService["voter"],
  winnerDevice: Device,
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
    function assignment(device: Device) {
      const { handle, credential } = election[device];
      return privateAssignment(pins, handle, { history, credential });
    }
    const primary = assignment("primary");
    async function prepare(page: Page, device: Device, choice: "yes" | "no") {
      const bytes = device === "primary" ? primary : assignment(device);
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
    const winner = await prepare(second, winnerDevice, "no");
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
      if (winnerDevice === "primary") {
        const conflict = first.locator('main[data-phase="conflict"]');
        await conflict.locator('output[data-testid="conflict-displaced"]').waitFor();
        assert.equal(await first.getByTestId("retry").count(), 0);
        assert.equal(await first.getByTestId("check-recording").count(), 0);
        assert.equal(await first.getByRole("button").count(), 1);
        assert(await first.getByTestId("reset").isVisible());
      } else {
        await first
          .locator('main[data-phase="retry"] output')
          .filter({ hasText: "A different entry appears" })
          .waitFor();
      }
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
    const encrypted = await savedDigest(first);
    await checkOccupied();
    assert.deepEqual(await savedDigest(first), encrypted);
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head"]);
    // A new session must recover the encrypted original without starting
    // over at the now-current head. Only the unresolved case can retry.
    if (winnerDevice === "primary") await first.getByTestId("reset").click();
    await first.reload();
    await delayed.open();
    await first.getByTestId("retry").waitFor();
    await checkOccupied();
    assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head", "/api/head"]);
    if (winnerDevice === "second") {
      const replay = await stale(() => first.getByTestId("retry").click());
      assert(replay === saved, "retry changed the signed submission or expected head");
      assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/head", "/api/head", "/api/cast"]);
    }
    assert.deepEqual(await savedDigest(first), encrypted);
    assert(await second.getByTestId("receipt").isVisible());
    assert.deepEqual(await voter.head(), recorded);
  } finally {
    await browser.close();
  }
}

for (const winnerDevice of ["second", "primary"] as const) {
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
        await race(site.origin, election, roll, voter, winnerDevice);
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
}
console.log(
  chosenEngine() +
    " retained both interrupted ballots after reload and offered no retry for a displaced revision.",
);
