// The separate device signs a downloaded request. No test functions are injected.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright-core";
import type { Head, Pins, Recording } from "../remote/format2/recording.ts";
import type { ElectionService } from "../remote/format2/service.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { checkPage } from "./accessibility.ts";

type Sign = (message: Uint8Array) => Promise<Uint8Array>;
interface VoterView {
  readonly history: Buffer;
  readonly credential: Buffer;
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// Lose the first response only after the durable write.
export function withLostResponse(voter: ElectionService["voter"]): {
  port: ElectionService["voter"];
  check: () => Promise<void>;
} {
  let first: { head: Head; submission: Buffer; record: Recording } | undefined;
  let casts = 0;
  return {
    port: {
      head: voter.head,
      async cast(head, submission) {
        const record = await voter.cast(head, submission);
        casts++;
        if (!first) {
          first = { head, submission: Buffer.from(submission), record };
          throw Error("response-lost");
        }
        if (casts === 2) {
          assert.deepEqual(head, first.head);
          assert.deepEqual(Buffer.from(submission), first.submission);
          assert.deepEqual(record, first.record);
        }
        return record;
      },
    },
    async check() {
      assert(first);
      assert.equal(casts, 3);
      const before = await voter.head();
      assert.deepEqual(await voter.cast(first.head, first.submission), first.record);
      assert.deepEqual(await voter.head(), before);
    },
  };
}

export async function voteTwice(
  browser: Browser,
  origin: string,
  election: VoterView & { pins: Pins; handle: Buffer; question: string },
  primary: Sign,
  replace: (expected: Head) => Promise<VoterView & { sign: Sign }>,
  voter: ElectionService["voter"],
): Promise<{ head: Head; trackers: string[]; receipts: Buffer[] }> {
  const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
  page.setDefaultTimeout(60000);
  try {
    const unexpected: string[] = [];
    let apiRequests = 0;
    page.on("pageerror", () => unexpected.push("page error"));
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol === "blob:") return;
      if (url.pathname === "/api/head" || url.pathname === "/api/cast") apiRequests++;
      if (
        url.origin !== origin ||
        url.search ||
        url.hash ||
        !["/", "/app.js", "/style.css", "/api/head", "/api/cast"].includes(url.pathname)
      )
        unexpected.push(url.pathname);
    });
    const response = await page.goto(origin + "/");
    assert(response?.ok() && page.url() === origin + "/");
    const field = (id: string) => page.getByTestId(id);
    const phase = async (name: string) => {
      await page.locator('main[data-phase="' + name + '"]').waitFor();
      await checkPage(page, "voter " + name);
    };
    const upload = async (id: string, buffer: Buffer) =>
      field(id).setInputFiles({ name: id + ".bin", mimeType: "application/octet-stream", buffer });
    const code = field("assignment-code");
    async function openAssignment(bytes: Buffer, expected = digest(bytes)) {
      assert.equal(await code.inputValue(), "");
      if (expected) await code.fill(expected);
      await upload("assignment", bytes);
    }
    async function mismatch(bytes: Buffer, expected: string) {
      const before = apiRequests;
      await openAssignment(bytes, expected);
      await phase("mismatch");
      assert.equal(await code.count(), 0);
      assert.equal(await field("retry").count(), 0);
      await field("reset").click();
      assert.equal(await code.inputValue(), "");
      assert.equal(apiRequests, before, "mismatched assignment contacted the voting service");
    }
    await phase("start");
    // A matching file code does not authenticate the election inside it.
    const wrongElection = privateAssignment(
      { ...election.pins, definition: "00".repeat(32) },
      election.handle,
      election,
    );
    await openAssignment(wrongElection);
    await phase("error");
    await field("reset").click();
    async function cast(view: VoterView, sign: Sign, choice: "yes" | "no") {
      const original = choice === "yes";
      const assignment = privateAssignment(
        election.pins,
        election.handle,
        view,
        original ? undefined : election,
      );
      if (original) {
        await mismatch(assignment, "");
        await mismatch(assignment, digest(wrongElection));
      }
      await openAssignment(assignment);
      await phase("choose");
      assert.equal(await code.count(), 0);
      assert.equal(await field("question").textContent(), election.question);
      assert(await field("review").isDisabled());
      await field("blank").check();
      await field("review").click();
      await field("edit").click();
      await field(choice).check();
      await field("review").click();
      await phase("review");
      await field("prepare").click();
      await phase("sign");
      const download = page.waitForEvent("download");
      await field("request").click();
      const request = readFileSync(await (await download).path());
      await upload("signature", Buffer.from(await sign(request)));
      if (original) {
        await phase("retry");
        await page.reload();
        await phase("start");
        // An invalid code must neither disclose nor discard the saved packet.
        await mismatch(assignment, digest(assignment) + "\n");
        await openAssignment(assignment);
        await phase("retry");
        await field("retry").click();
      }
      await phase("recorded");
      const tracker = await field("tracker").textContent();
      assert(tracker && /^[0-9a-f]{64}$/.test(tracker));
      const { root, size } = await voter.head();
      assert.equal(size, original ? 8 : 10);
      const ticket = page.waitForEvent("download");
      await field("receipt").click();
      const receipt = readFileSync(await (await ticket).path());
      assert.deepEqual(JSON.parse(receipt.toString()), {
        pin: election.pins.definition,
        code: election.pins.election,
        tracker,
        revision: original ? 1 : 2,
      });
      return { head: { root, size }, tracker, receipt };
    }
    const first = await cast(election, primary, "yes");
    const next = await replace(first.head);
    await page.bringToFront();
    await page.reload();
    const second = await cast(next, next.sign, "no");
    assert.notEqual(first.tracker, second.tracker);
    assert.deepEqual(unexpected, []);
    return {
      head: second.head,
      trackers: [first.tracker, second.tracker],
      receipts: [first.receipt, second.receipt],
    };
  } finally {
    await page.close();
  }
}

// Reopen the exact downloads in a separate offline browser context. The pins
// come from the organizer, never from the receipts being checked.
export async function checkReceipts(
  browser: Browser,
  pins: Pins,
  receipts: Buffer[],
  tally: Buffer,
  expected: readonly ("excluded" | "counted")[] = ["excluded", "counted"],
): Promise<void> {
  const page = await browser.newPage({ offline: true, viewport: { width: 375, height: 760 } });
  try {
    await page.goto(pathToFileURL("build/web/remote/offline.html").href);
    await page.fill("#pin", pins.definition);
    await page.fill("#code", pins.election);
    await page.setInputFiles("#record", {
      name: "record.svt",
      mimeType: "application/octet-stream",
      buffer: tally,
    });
    assert.equal(receipts.length, expected.length);
    for (const [i, buffer] of receipts.entries()) {
      await page.setInputFiles("#receipt", {
        name: "receipt.json",
        mimeType: "application/json",
        buffer,
      });
      assert.equal(await page.locator("#verdict").count(), 0);
      await page.getByRole("button", { name: "Check my receipt", exact: true }).click();
      const status = expected[i];
      assert(status);
      await page.locator('[data-status="' + status + '"]').waitFor({ timeout: 90000 });
      await checkPage(page, "offline " + status);
    }
  } finally {
    await page.close();
  }
}
