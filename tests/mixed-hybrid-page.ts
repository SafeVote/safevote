// Sign the ordinary hosted page's download with the original hybrid device.
// The same election permits a separately enrolled platform credential.
import assert from "node:assert/strict";
import { createECDH, hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { verifyAdmissionReceipt } from "../clients/typescript/safevote.ts";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { receiptEvidence } from "../ui/receipt/request.ts";
import { chosenEngine } from "./browser.ts";
import { parse } from "./helpers.ts";
import { startPlatformSession } from "./platform-session.ts";

function originalCredential(history: Buffer) {
  assert.equal(history.toString("ascii", 0, 4), "SVA1");
  assert.deepEqual(
    [4, 8, 12].map((i) => history.readUInt32BE(i)),
    [1, 0, 0],
  );
  let offset = 16;
  for (let i = 0; i < 2; i++) offset += 4 + history.readUInt32BE(offset);
  const credential = history.subarray(offset + 4);
  assert.equal(credential.length, history.readUInt32BE(offset));
  return credential;
}

export async function checkMixedCredentialPage(browser: Browser): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "sv-mixed-voter-"));
  const cleanup: (() => void | Promise<void>)[] = [];
  try {
    const platform = await startPlatformSession([...createECDH("prime256v1").generateKeys()]);
    cleanup.push(() => platform.close());
    const pins = {
      definition: platform.pin.toString("hex"),
      election: platform.code.toString("hex"),
    };
    const original = {
      history: platform.history,
      credential: originalCredential(platform.history),
    };
    assert.equal(hash("sha256", original.credential), platform.oldId.toString("hex"));
    const assignment = privateAssignment(pins, platform.handle, original);
    const store = await openRecordingStore(join(directory, "poll.sqlite"), pins, platform.history);
    cleanup.push(() => store.close());
    const service = electionService(store, async (input) => platform.operators.witness(input));
    const site = await startVoterServer({ pins, assets: voterAssets(), voter: service.voter });
    cleanup.push(() => site.close());
    const page = await browser.newPage({ locale: "en-US" });
    cleanup.push(() => page.close());
    page.setDefaultTimeout(60000);
    let casts = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/cast") casts++;
    });
    const field = (id: string) => page.getByTestId(id);
    const phase = (label: string) => page.locator('main[data-phase="' + label + '"]').waitFor();
    async function open(bytes: Buffer) {
      await field("assignment-code").fill(hash("sha256", bytes));
      await field("assignment").setInputFiles({
        name: "assignment.json",
        mimeType: "application/json",
        buffer: bytes,
      });
    }
    async function download(id: string, filename: string) {
      const event = page.waitForEvent("download");
      await field(id).click();
      const saved = await event;
      assert.equal(saved.suggestedFilename(), filename);
      return readFileSync(await saved.path());
    }
    assert((await page.goto(site.origin))?.ok());
    await open(
      privateAssignment({ ...pins, definition: "00".repeat(32) }, platform.handle, original),
    );
    await phase("error");
    assert.equal(casts, 0);
    await field("reset").click();
    await open(assignment);
    await phase("choose");
    assert(
      await page
        .getByText(/Allowed signing keys.*device-held hybrid key.*device passkey/)
        .isVisible(),
    );
    await page.locator("#language-es").click();
    assert(
      await page
        .getByText(/clave híbrida guardada en el dispositivo.*llave de acceso del dispositivo/)
        .isVisible(),
    );
    await page.locator("#language-en").click();
    await field("yes").check();
    await field("review").click();
    await phase("review");
    await field("prepare").click();
    await phase("sealed");
    const tracker = await field("draft-tracker").innerText();
    await field("proceed").click();
    await phase("sign");
    const statement = await download("request", "safevote-test-request.bin");
    assert.equal(hash("sha256", statement), tracker);
    const wrongCode = Buffer.from(statement);
    const at = wrongCode.indexOf(platform.code);
    assert(at >= 0);
    wrongCode[at] = wrongCode.readUInt8(at) ^ 1;
    await assert.rejects(platform.signHybrid(wrongCode), /invalid-hybrid-statement/);
    await assert.rejects(platform.signHybrid(platform.statement), /invalid-hybrid-statement/);
    await field("signature").setInputFiles({
      name: "signature.bin",
      mimeType: "application/octet-stream",
      buffer: await platform.signHybrid(statement),
    });
    await phase("recorded");
    assert.equal(await field("tracker").innerText(), tracker);
    const receipt = parse((await download("receipt", "receipt-1.json")).toString());
    assert.deepEqual(receipt, { pin: pins.definition, code: pins.election, tracker, revision: 1 });
    const recorded = await service.voter.head();
    assert.equal(recorded.size, 8);
    const reply = await verifyAdmissionReceipt(
      ".lake/build/bin/safevote",
      "test",
      platform.pin,
      platform.code,
      receiptEvidence(recorded.history, { tracker, revision: 1 }),
    );
    assert.deepEqual(parse(Buffer.from(reply).toString()), {
      status: "present",
      root: recorded.root,
      size: recorded.size,
    });
    assert.equal(casts, 1);

    // Move the actual account to the other allowed family. The old assignment is stale.
    // Supply the proper prior for the replacement, so its refusal does not rely on missing evidence.
    const change = await service.registrar.replace(
      recorded,
      await platform.signAmendment(platform.statement),
      platform.credential,
    );
    const replacement = privateAssignment(
      pins,
      platform.handle,
      { history: change.history, credential: platform.credential },
      { history: recorded.history, credential: original.credential },
    );
    for (const file of [assignment, replacement]) {
      await field("reset").click();
      await open(file);
      await phase("error");
      assert.equal(await field("request").count(), 0);
      assert.equal(await field("review").count(), 0);
    }
    assert.equal(casts, 1);
    assert.equal((await service.voter.head()).size, 9);
    console.log(
      chosenEngine() +
        " cast with the original hybrid credential under a mixed policy and verified receipt 1.",
    );
  } finally {
    try {
      for (const stop of cleanup.toReversed()) await stop();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
