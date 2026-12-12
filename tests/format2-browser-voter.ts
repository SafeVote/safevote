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
import { itemsOf, parse } from "./helpers.ts";

type Sign = (message: Uint8Array) => Promise<Uint8Array>;
interface VoterView {
  readonly history: Buffer;
  readonly credential: Buffer;
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// Lose each first response only after its durable write. Recover revision one
// by reading public history, then exercise exact resubmission on revision two.
export function withLostResponse(voter: ElectionService["voter"]): {
  port: ElectionService["voter"];
  check: (trackers: readonly string[]) => Promise<void>;
} {
  const committed: { head: Head; submission: Buffer; record: Recording }[] = [];
  const replayed: string[] = [];
  return {
    port: {
      head: voter.head,
      async cast(head, submission) {
        const record = await voter.cast(head, submission);
        const first = committed.at(-1);
        if (!first || record.position !== first.record.position) {
          committed.push({ head, submission: Buffer.from(submission), record });
          throw Error("response-lost");
        }
        replayed.push(record.tracker);
        assert.deepEqual(head, first.head);
        assert.deepEqual(Buffer.from(submission), first.submission);
        assert.deepEqual(record, first.record);
        return record;
      },
    },
    async check(trackers) {
      assert.deepEqual(replayed, trackers.slice(1));
      assert.deepEqual(
        committed.map(({ record }) => record.tracker),
        trackers,
      );
      // Separately exercise server idempotence, including the earlier
      // credential, after the browser journey and its request assertions.
      const before = await voter.head();
      for (const { head, submission, record } of committed)
        assert.deepEqual(await voter.cast(head, submission), record);
      assert.deepEqual(await voter.head(), before);
    },
  };
}

export async function voteWithReplacement(
  browser: Browser,
  origin: string,
  election: VoterView & { pins: Pins; handle: Buffer; question: string },
  primary: Sign | undefined,
  replace: (expected: Head) => Promise<VoterView & { sign: Sign }>,
  voter: ElectionService["voter"],
): Promise<{
  head: Head;
  trackers: string[];
  receipts: Buffer[];
  admissions: { position: number; history: Buffer }[];
}> {
  const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
  page.setDefaultTimeout(60000);
  try {
    const unexpected: string[] = [];
    const apiRequests: string[] = [];
    let networkRequests = 0;
    page.context().on("request", (request) => {
      if (/^https?:/.test(request.url())) networkRequests++;
    });
    page.on("pageerror", () => unexpected.push("page error"));
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol === "blob:") return;
      if (url.pathname === "/api/head" || url.pathname === "/api/cast")
        apiRequests.push(url.pathname);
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
    async function download(id: string, name: string) {
      const event = page.waitForEvent("download");
      await field(id).click();
      const saved = await event;
      assert.equal(saved.suggestedFilename(), name);
      return readFileSync(await saved.path());
    }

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
      const before = apiRequests.length;
      await openAssignment(bytes, expected);
      await phase("mismatch");
      assert.equal(await code.count(), 0);
      assert.equal(await field("retry").count(), 0);
      await field("reset").click();
      assert.equal(await code.inputValue(), "");
      assert.equal(
        apiRequests.length,
        before,
        "mismatched assignment contacted the voting service",
      );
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
    async function cast(view: VoterView, sign: Sign, original: boolean, revision: number) {
      const assignment = privateAssignment(
        election.pins,
        election.handle,
        view,
        original ? undefined : election,
      );
      if (revision === 1) {
        await mismatch(assignment, "");
        await mismatch(assignment, digest(wrongElection));
      }
      // Opening, preparing the handoff, downloading the request and importing the signature.
      const signingHeads = Array<string>(4).fill("/api/head");
      const start = apiRequests.length;
      await openAssignment(assignment);
      await phase("choose");
      assert.equal(await code.count(), 0);
      assert.equal(await field("question").textContent(), election.question);
      assert(await field("review").isDisabled());
      await field("blank").check();
      await field("review").click();
      await field("edit").click();
      await field(original ? "yes" : "no").check();
      await field("review").click();
      await phase("review");
      const reviewedAnswer = await field("draft-answer").innerText();
      await field("prepare").click();
      await phase("sealed");
      const draftTracker = field("draft-tracker");
      const firstTracker = await draftTracker.innerText();
      assert.match(firstTracker, /^[0-9a-f]{64}$/);
      assert.equal(await field("request").count(), 0);
      if (revision === 1) {
        const beforeChallenge = networkRequests;
        await page.context().setOffline(true);
        try {
          await field("challenge").click();
          await phase("checked");
          assert.equal(await draftTracker.innerText(), firstTracker);
          assert.equal(await field("draft-answer").innerText(), reviewedAnswer);
          for (const id of ["proceed", "request", "signature", "receipt"])
            assert.equal(await field(id).count(), 0);
          await field("review-again").click();
          await phase("review");
          assert.equal(
            networkRequests,
            beforeChallenge,
            "opening the challenged ballot contacted the network",
          );
        } finally {
          await page.context().setOffline(false);
        }
        await field("prepare").click();
        await phase("sealed");
        assert.notEqual(await draftTracker.innerText(), firstTracker);
      }
      const sealedTracker = await draftTracker.innerText();
      await field("proceed").click();
      await phase("sign");
      const request = await download("request", "safevote-test-request.bin");
      assert.equal(digest(request), sealedTracker);
      assert.equal(await field("request-digest").textContent(), digest(request));
      await upload("signature", Buffer.from(await sign(request)));
      await phase("retry");
      assert.equal(await field("receipt").count(), 0);
      const committed = await voter.head();
      await page.reload();
      await phase("start");
      // A wrong code cannot disclose or discard the saved packet. A valid
      // reopen must recheck the assignment without fetching a newer head.
      await mismatch(assignment, digest(assignment) + "\n");
      if (!original) {
        // Keep the retry key and slot, but claim the new credential was
        // already valid at the opening. Even with a matching file digest,
        // Lean must reject this prior and leave the saved packet untouched.
        const parts = itemsOf(parse(assignment.toString()));
        await openAssignment(Buffer.from(JSON.stringify(parts.with(6, parts[4]))));
        await phase("error");
        assert.equal(await field("retry").count(), 0);
        await field("reset").click();
      }
      await openAssignment(assignment);
      await phase("retry");
      for (const id of [
        "receipt",
        "request",
        "signature",
        "prepare",
        "admission-options",
        "admission-position",
      ])
        assert.equal(await field(id).count(), 0);
      assert.deepEqual(apiRequests.slice(start), [...signingHeads, "/api/cast"]);
      const recoveryPath = revision === 1 ? "/api/head" : "/api/cast";
      if (revision === 1) {
        const [headRequest] = await Promise.all([
          page.waitForRequest(origin + "/api/head"),
          field("check-recording").click(),
        ]);
        assert.equal(headRequest.method(), "POST");
        const { definition, election: electionCode } = election.pins;
        assert(
          headRequest.postData() === JSON.stringify({ definition, election: electionCode }),
          "a read-only recording check must send exactly the public pins",
        );
      } else {
        await field("retry").click();
      }
      await phase("recorded");
      assert.deepEqual(apiRequests.slice(start), [...signingHeads, "/api/cast", recoveryPath]);
      const tracker = await field("tracker").textContent();
      assert(tracker && /^[0-9a-f]{64}$/.test(tracker));
      assert.equal(tracker, sealedTracker);
      assert.deepEqual(await voter.head(), committed);
      const { root, size } = committed;
      assert.equal(size, original ? 8 : 8 + revision);
      const receiptName = "receipt-" + revision + ".json";
      const receipt = await download("receipt", receiptName);
      assert.deepEqual(parse(receipt.toString()), {
        pin: election.pins.definition,
        code: election.pins.election,
        tracker,
        revision,
      });
      assert.equal(await field("admission-download").isVisible(), false);
      assert.equal(await field("admission-position").count(), 0);
      const beforeDownload = networkRequests;
      await page.context().setOffline(true);
      await field("admission-options").click();
      assert.equal(await field("admission-position").count(), 0);
      const history = await download("admission-download", "witnessed-admission.sva");
      assert.deepEqual(history, committed.history);
      const shown = await field("admission-position").textContent();
      assert.equal(shown, String(size - 1));
      const position = Number(shown);
      // The optional disclosure clears its private position on close.
      await field("admission-options").click();
      await field("admission-options").click();
      assert.equal(await field("admission-position").count(), 0);
      assert.deepEqual(await download("receipt", receiptName), receipt);
      assert.equal(networkRequests, beforeDownload);
      await page.context().setOffline(false);
      // After verification the saved packet must be gone. Reopening now
      // fetches the current history, whose next revision no longer matches.
      await field("reset").click();
      await openAssignment(assignment);
      await phase("error");
      assert.deepEqual(apiRequests.slice(start), [
        ...signingHeads,
        "/api/cast",
        recoveryPath,
        "/api/head",
      ]);
      assert.equal(await field("retry").count(), 0);
      return { head: { root, size }, tracker, receipt, admission: { history, position } };
    }
    const first = primary ? await cast(election, primary, true, 1) : undefined;
    const next = await replace(first?.head ?? (await voter.head()));
    await page.bringToFront();
    await page.reload();
    const replacement = await cast(next, next.sign, false, first ? 2 : 1);
    if (first) assert.notEqual(first.tracker, replacement.tracker);
    const ballots = first ? [first, replacement] : [replacement];
    assert.deepEqual(unexpected, []);
    return {
      head: replacement.head,
      trackers: ballots.map(({ tracker }) => tracker),
      receipts: ballots.map(({ receipt }) => receipt),
      admissions: ballots.map(({ admission }) => admission),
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
