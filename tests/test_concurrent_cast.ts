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
import {
  checkRecording,
  checkReissue,
  propose,
  proposeReissue,
} from "../remote/format2/recording.ts";
import { electionService, type ElectionService } from "../remote/format2/service.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { voterCatalogues } from "../ui/i18n/voter.ts";
import type { State } from "../ui/format2-voter/session.ts";
import { checkPage } from "./accessibility.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { fieldsOf, parse, textOf } from "./helpers.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { observerFixture, observerHandout } from "./observer-fixture.ts";

async function switchLanguage(
  page: Page,
  locale: keyof typeof voterCatalogues,
  phase: State["phase"],
) {
  const button = page.locator("#language-" + locale);
  await button.press("Enter");
  assert(await button.evaluate((el) => el.matches(":focus")));
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("html").getAttribute("lang"), locale);
  assert.equal(await page.title(), voterCatalogues[locale].pageTitle);
  assert.equal(await page.locator("main").getAttribute("data-phase"), phase);
  assert.equal(await page.locator("h1").innerText(), voterCatalogues[locale][`phase.${phase}`]);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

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

// Observe even writes that would restore identical bytes. A fresh page
// after reload gets a fresh prototype and a new observer when needed.
function watchRetryWrites(page: Page) {
  return page.evaluateHandle(() => {
    const writes: string[] = [];
    // oxlint-disable-next-line typescript/unbound-method -- Forward the original receiver with apply.
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (this.name === "safevote.format2.retry" && args[1] === "readwrite") writes.push(this.name);
      return transaction.apply(this, args);
    };
    return writes;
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
    const first = await browser.newPage({ viewport: { width: 320, height: 600 } });
    const second = await browser.newPage();
    const calls: string[] = [];
    // Keep native chooser interception active for the whole keyboard
    // journey, including the keydown that opens the very first chooser.
    let choosers = 0;
    first.on("filechooser", () => {
      choosers++;
    });
    let networkRequests = 0;
    first.context().on("request", (request) => {
      if (/^https?:/.test(request.url())) networkRequests++;
    });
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
      async function open(translate = false) {
        const field = page.getByTestId("assignment-code");
        await field.fill(code);
        if (translate) {
          await switchLanguage(page, "es", "start");
          assert((await field.inputValue()) === code, "switching cleared the assignment code");
          await checkPage(page, "Spanish assignment");
        }
        await upload(page, "assignment", bytes);
      }
      page.setDefaultTimeout(60000);
      await page.goto(origin);
      await open(page === first);
      await page.getByTestId(choice).check();
      const signed = page.locator("main bdi");
      const labels = await signed.allTextContents();
      if (page === first) {
        await checkPage(page, "Spanish marked ballot");
        await switchLanguage(page, "en", "choose");
        assert(await page.getByTestId(choice).isChecked());
        assert.deepEqual(await signed.allTextContents(), labels);
      }
      await page.getByTestId("review").click();
      if (page === first) {
        const answer = await signed.allTextContents();
        await switchLanguage(page, "es", "review");
        assert.deepEqual(await signed.allTextContents(), answer);
        await checkPage(page, "Spanish ballot review");
      }
      await page.getByTestId("prepare").click();
      await page.getByTestId("proceed").click();
      if (page === first) {
        const digest = page.getByTestId("request-digest");
        const before = await digest.textContent();
        await checkPage(page, "Spanish signature handoff");
        await switchLanguage(page, "en", "sign");
        assert((await digest.textContent()) === before, "signing request changed");
      }
      const download = page.waitForEvent("download");
      await page.getByTestId("request").click();
      const request = readFileSync(await (await download).path());
      const signature = await roll[device].sign(request);
      return { open, submit: () => upload(page, "signature", signature) };
    }
    const delayed = await prepare(first, "primary", "yes");
    const winner = await prepare(second, winnerDevice, "no");
    // Pause a real cast while changing languages. The only request must
    // still finish, with the same receipt and witnessed evidence available.
    const release = Promise.withResolvers<void>();
    const cast = origin + "/api/cast";
    // The primary request leaves the device after its final head check.
    // Delay only its delivery, so a second valid request can win that slot.
    const resume = Promise.withResolvers<void>();
    await first.route(
      cast,
      async (route) => {
        await resume.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await Promise.all([first.waitForRequest(cast), delayed.submit()]);
    let submissions = 0;
    second.on("request", (request) => {
      if (request.url() === cast) submissions++;
    });
    await second.route(
      cast,
      async (route) => {
        await release.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await Promise.all([second.waitForRequest(cast), winner.submit()]);
      await switchLanguage(second, "es", "busy");
    } finally {
      release.resolve();
    }
    await second.getByTestId("receipt").waitFor();
    const recorded = await voter.head();
    assert.equal(recorded.size, opening.size + 1);
    const tracker = await second.getByTestId("tracker").textContent();
    await second.getByTestId("admission-options").click();
    const evidence = second.waitForEvent("download");
    await second.getByTestId("admission-download").click();
    assert.deepEqual(readFileSync(await (await evidence).path()), recorded.history);
    await checkPage(second, "Spanish recorded ballot and saved evidence");
    await switchLanguage(second, "en", "recorded");
    assert.equal(submissions, 1);
    assert((await second.getByTestId("tracker").textContent()) === tracker, "tracker changed");
    const admissionPosition = second.getByTestId("admission-position");
    assert(await admissionPosition.isVisible());
    assert.equal(await admissionPosition.textContent(), String(opening.size));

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
    // WebKit on macOS uses Option+Tab to visit all controls. Press keys
    // on the page itself so a locator cannot silently repair missing focus.
    const tab = chosenEngine() === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    async function focused(id: string) {
      const active = await first.evaluate(async () => {
        await new Promise<number>(requestAnimationFrame);
        const element = document.activeElement;
        if (!element) return null;
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return {
          id: element.getAttribute("data-testid"),
          // Bounding rectangles have subpixel edges, scrolling uses whole pixels.
          fits:
            left >= 0 &&
            right <= innerWidth &&
            Math.ceil(top) >= 0 &&
            Math.floor(bottom) <= innerHeight,
          reflow: document.documentElement.scrollWidth <= innerWidth,
        };
      });
      assert.deepEqual(active, { id, fits: true, reflow: true });
    }
    async function tabTo(id: string) {
      await first.keyboard.press(tab);
      await focused(id);
    }
    async function choose(buffer: Buffer, ext: ".sva" | ".svj" | ".json" = ".sva") {
      const control =
        ext === ".json"
          ? "observer-notice"
          : ext === ".sva"
            ? "compare-history"
            : "compare-observer";
      assert.equal(await first.getByTestId(control).getAttribute("accept"), ext);
      await focused(control);
      const prior = choosers;
      const [chooser] = await Promise.all([
        first.waitForEvent("filechooser"),
        first.keyboard.press("Enter"),
      ]);
      assert.equal(choosers, prior + 1);
      assert.equal(chooser.isMultiple(), false);
      await chooser.setFiles({
        name: "independent" + ext,
        mimeType: "application/octet-stream",
        buffer,
      });
    }
    async function checkRecord() {
      await first.getByTestId("check-recording").waitFor();
      await tabTo("check-recording");
      await first.keyboard.press("Enter");
    }
    async function checkOccupied() {
      const [request] = await Promise.all([
        first.waitForRequest(origin + "/api/head"),
        checkRecord(),
      ]);
      assert.equal(request.method(), "POST");
      assert(request.postData() === JSON.stringify(pins), "check must send only the public pins");
      if (winnerDevice === "primary") {
        const conflict = first.locator('main[data-phase="conflict"]');
        await conflict.locator('output[data-testid="conflict-displaced"]').waitFor();
        assert.equal(await first.getByTestId("retry").count(), 0);
        assert.equal(await first.getByTestId("check-recording").count(), 0);
        // The native file picker is also exposed as a button.
        assert.equal(await conflict.locator("button").count(), 1);
        assert(await first.getByTestId("compare-history").isVisible());
        assert(await first.getByTestId("reset").isVisible());
      } else {
        await first.locator('main[data-phase="retry"] output[data-check="occupied"]').waitFor();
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

    const saved = await stale(async () => resume.resolve());
    const encrypted = await savedDigest(first);
    await switchLanguage(first, "es", "retry");
    assert.deepEqual(await savedDigest(first), encrypted);
    assert.equal(await first.getByTestId("compare-history").count(), 0);
    await checkOccupied();

    const packet = Buffer.from(textOf(fieldsOf(parse(saved))["submission"]), "base64");
    async function admitSaved(prior: Buffer) {
      const proposal = await propose(pins, prior, packet);
      const note = Buffer.from(await election.operators.witness(proposal.checkpoint));
      return checkRecording(pins, prior, packet, note);
    }

    type Source = { history: Buffer; size: number; root: string };
    async function compareLocal(
      initial: "pending" | "occupied" | "displaced" | "changed" | "seen",
      service: Source = recorded,
    ) {
      const before = networkRequests;
      await first.context().setOffline(true);
      const writes = await watchRetryWrites(first);
      const picker = first.getByTestId("compare-history");
      const options = first.getByTestId("checkpoint-options");
      const references = first.getByTestId("checkpoint-download");
      const disclosure = first.getByTestId("fork-options");
      const download = first.getByTestId("fork-download");
      async function noExport() {
        assert.equal(await disclosure.count(), 0);
        assert.equal(await download.count(), 0);
      }
      await noExport();
      assert.equal(await options.count(), 0);
      assert.equal(await references.count(), 0);
      const retry = initial === "pending" || initial === "occupied";
      const original = retry ? "unresolved" : initial;
      await checkPage(first, "interrupted ballot " + initial);
      if (retry) {
        await tabTo("check-recording");
        await tabTo("retry");
      }
      await tabTo("compare-history");
      const conflict = first.locator('main[data-phase="conflict"]');
      async function unchanged() {
        assert.deepEqual(await savedDigest(first), encrypted);
        assert.deepEqual(await writes.jsonValue(), []);
        assert.equal(networkRequests, before);
        for (const id of [
          "receipt",
          "tracker",
          "admission-options",
          "signature",
          "request",
          "prepare",
        ])
          assert.equal(await first.getByTestId(id).count(), 0);
      }
      async function compare(
        selected: Source,
        relation: "same" | "first-shorter" | "second-shorter" | "fork",
        secondFinding: "exact" | "unresolved" | "displaced" | "seen" | "changed",
      ) {
        await choose(selected.history);
        await conflict.getByTestId("comparison-" + relation).waitFor();
        await focused("comparison-" + relation);
        await checkPage(first, "interrupted ballot comparison " + initial + " " + relation);
        const finding = conflict.getByTestId("conflict-" + original);
        assert(await finding.isVisible());
        if (retry) {
          assert.equal(await finding.innerText(), voterCatalogues.en[`original.${initial}`]);
        }
        assert(await conflict.getByTestId("second-" + secondFinding).isVisible());
        assert.equal(await first.getByTestId("retry").count(), 0);
        assert.equal(await first.getByTestId("check-recording").count(), 0);
        for (const id of [
          "comparison-unavailable",
          "observer-authenticated",
          "observer-unavailable",
        ])
          assert.equal(await first.getByTestId(id).count(), 0);
        // The optional file identifies exactly these two verified checkpoints.
        // No tracker, personal result, source filename or ballot bytes cross over.
        assert.equal(await references.isVisible(), false);
        await tabTo("checkpoint-options");
        await first.keyboard.press("Space");
        await references.waitFor();
        await checkPage(first, "private checkpoint references");
        await tabTo("checkpoint-download");
        assert.equal(
          await references.getAttribute("aria-describedby"),
          "checkpoint-help checkpoint-privacy",
        );
        const savedReferences = first.waitForEvent("download");
        await first.keyboard.press("Enter");
        const exported = await savedReferences;
        assert.equal(exported.suggestedFilename(), "checkpoint-references.json");
        assert.deepEqual(parse(readFileSync(await exported.path(), "utf8")), {
          first: { size: service.size, root: service.root },
          second: { size: selected.size, root: selected.root },
        });
        const position = first.getByTestId("first-difference");
        if (relation === "fork") {
          assert.equal(await position.textContent(), String(opening.size));
          assert.equal(await picker.count(), 0);
          assert.equal(await first.getByTestId("observer-options").count(), 0);
          assert.equal(await download.isVisible(), false);
          assert.equal(
            await conflict.getByTestId("comparison-fork").getAttribute("aria-describedby"),
            "comparison-difference",
          );
          await tabTo("fork-options");
          await first.keyboard.press("Space");
          await download.waitFor();
          await checkPage(first, "interrupted ballot evidence export");
          await tabTo("fork-download");
          assert.equal(await download.getAttribute("aria-describedby"), "fork-privacy");
          const event = first.waitForEvent("download");
          await first.keyboard.press("Enter");
          const file = await event;
          assert.equal(file.suggestedFilename(), "disputed-history.sva");
          assert.deepEqual(readFileSync(await file.path()), recorded.history);
          assert(await position.isVisible());
          assert.equal(await picker.count(), 0);
          await switchLanguage(first, "en", "conflict");
          assert(await references.isVisible());
          assert(await download.isVisible());
          assert.equal(await position.textContent(), String(opening.size));
          await switchLanguage(first, "es", "conflict");
          await tabTo("checkpoint-options");
          await tabTo("checkpoint-download");
          await tabTo("fork-options");
          await tabTo("fork-download");
        } else {
          await noExport();
          assert.equal(await position.count(), 0);
          assert(await picker.isVisible());
          assert.equal(await picker.getAttribute("aria-invalid"), null);
          await tabTo("compare-history");
        }
        assert(await conflict.getByTestId("reset").isVisible());
        await unchanged();
      }

      async function invalid() {
        await choose(recorded.history.subarray(0, -1));
        await first.getByTestId("comparison-unavailable").waitFor();
        await focused("compare-history");
        assert.equal(await picker.getAttribute("aria-invalid"), "true");
        assert.equal(await picker.getAttribute("aria-describedby"), "compare-error compare-help");
        await checkPage(first, "interrupted ballot rejected file " + initial);
        await noExport();
        assert.equal(await first.getByTestId("retry").count(), retry ? 1 : 0);
        if (!retry) assert(await conflict.getByTestId("conflict-" + original).isVisible());
        await unchanged();
      }
      async function compareObserver() {
        const { code, bundle, identity, source, collectedAt } = observerFixture(
          pins,
          opening.history,
          new Date(Date.now() + 60_000).toISOString().slice(0, 19) + "Z",
        );
        const wrong = (code[0] === "0" ? "1" : "0") + code.slice(1);
        const input = first.getByTestId("observer-code");
        const result = first.getByTestId("observer-authenticated");
        const failure = first.getByTestId("observer-unavailable");
        await tabTo("observer-options");
        await first.keyboard.press("Space");
        await tabTo("observer-code");
        await checkPage(first, "observer code entry");
        async function select(expected: string, file: Buffer) {
          await input.fill(expected);
          await tabTo("compare-observer");
          await choose(file, ".svj");
        }
        async function rejected(expected: string, file: Buffer) {
          await select(expected, file);
          await failure.waitFor();
          await focused("observer-code");
          assert.equal(await input.inputValue(), "");
          assert.equal(await input.getAttribute("aria-invalid"), "true");
          assert.equal(await picker.getAttribute("aria-invalid"), null);
          assert.equal(await first.getByTestId("comparison-unavailable").count(), 0);
          assert.equal(await result.count(), 0);
          await unchanged();
        }

        // No file, including a genuine standalone history with a misleading
        // extension, can bypass the separate observer code or signature.
        await rejected(code + "\n", bundle);
        await rejected(wrong, bundle);
        // A valid witnessed history inside a tampered attestation must
        // never be accepted as a plain comparison instead.
        const edited = Buffer.from(bundle);
        const timestamp = edited.indexOf(collectedAt);
        assert(timestamp >= 0);
        edited.write(collectedAt[3] === "0" ? "1" : "0", timestamp + 3, "ascii");
        await rejected(code, edited);
        await rejected(code, opening.history);
        assert.equal(await options.count(), 0);
        assert(await first.getByTestId("retry").isVisible());
        await checkPage(first, "observer file rejected");
        await select(code, bundle);
        await result.waitFor();
        assert(await result.getByTestId("observer-recent").isVisible());
        await focused("comparison-second-shorter");
        const heading = conflict.getByTestId("comparison-second-shorter");
        assert.equal(await heading.getAttribute("aria-describedby"), "observer-result");
        assert(await conflict.getByTestId("second-unresolved").isVisible());
        assert.equal(await first.getByTestId("retry").count(), 0);
        assert.equal(await input.inputValue(), "");
        assert.equal(await input.isVisible(), false);
        for (const value of [code, identity, source, "independent.svj"])
          assert(!(await conflict.innerText()).includes(value));
        await unchanged();
        await switchLanguage(first, "es", "conflict");
        const spanish = await result.innerText();
        for (const key of [
          "observerVerified",
          "observer.recent",
          "observerWindow",
          "observerLimits",
        ] as const)
          assert(spanish.includes(voterCatalogues.es[key]));
        await checkPage(first, "Spanish authenticated observer comparison");
        async function anotherObserver() {
          await tabTo("checkpoint-options");
          await tabTo("compare-history");
          await tabTo("observer-options");
          await first.keyboard.press("Space");
          await tabTo("observer-code");
        }
        // Reassess the same signed bytes on a fast device clock. Collection
        // is exactly on the inclusive 24-hour boundary, but the opening
        // witness signed earlier. Correcting the clock restores recency.
        const collected = Date.parse(collectedAt);
        for (const [time, assessment] of [
          [collected + 86_400_000, "outside-window"],
          [collected, "recent"],
        ] as const) {
          await first.clock.setFixedTime(time);
          await anotherObserver();
          await select(code, bundle);
          await result.getByTestId("observer-" + assessment).waitFor();
          await focused("comparison-second-shorter");
          assert(await conflict.getByTestId("second-unresolved").isVisible());
          assert.equal(await first.getByTestId("retry").count(), 0);
          await unchanged();
        }
        // A correctly signed older copy still corroborates the same prefix.
        await anotherObserver();
        const older = observerFixture(pins, opening.history, "2001-01-01T00:00:00Z");
        await select(older.code, older.bundle);
        const outside = result.getByTestId("observer-outside-window");
        await outside.waitFor();
        assert.equal(await outside.innerText(), voterCatalogues.es["observer.outside-window"]);
        await focused("comparison-second-shorter");
        assert(await conflict.getByTestId("second-unresolved").isVisible());
        assert.equal(await first.getByTestId("retry").count(), 0);
        await unchanged();
        await anotherObserver();
        await rejected(wrong, bundle);
        assert((await failure.innerText()).includes(voterCatalogues.es.compareKept));
        assert(await heading.isVisible());
        assert(await options.isVisible());
        await checkPage(first, "Spanish observer retry with previous result");
        await switchLanguage(first, "en", "conflict");
        await first.keyboard.press(tab);
        assert(await first.locator("#language-es").evaluate((el) => el.matches(":focus")));
        await tabTo("checkpoint-options");
        await tabTo("compare-history");
      }

      if (initial === "displaced") {
        await invalid();
        assert.equal(await options.count(), 0);
        await compare(opening, "second-shorter", "unresolved");
        await invalid();
        assert(await conflict.getByTestId("comparison-second-shorter").isVisible());
        assert(await conflict.getByTestId("second-unresolved").isVisible());
        assert(await options.isVisible());
        await compare(recorded, "same", "displaced");

        // These test signers can witness two branches. Admit the exact saved
        // submission on a fork offline, leaving the live service untouched.
        const fork = await admitSaved(opening.history);
        assert.equal(fork.position, opening.size);
        assert.notEqual(fork.root, recorded.root);
        await compare({ ...fork, size: fork.position + 1 }, "fork", "exact");
      } else {
        if (initial === "occupied") {
          await invalid();
          await compareObserver();
        }
        await compare(
          initial === "pending" ? recorded : service,
          initial === "pending" ? "first-shorter" : "same",
          original,
        );
        await tabTo("observer-options");
      }
      await tabTo("reset");
      await first.keyboard.press("Enter");
      await first.locator('main[data-phase="start"]').waitFor();
      await noExport();
      assert.equal(await options.count(), 0);
      assert.equal(await references.count(), 0);
      await unchanged();
      await writes.dispose();
      await first.context().setOffline(false);
    }

    if (winnerDevice === "primary") await compareLocal("displaced");
    assert.deepEqual(await savedDigest(first), encrypted);
    const signingHeads = Array<string>(4).fill("/api/head");
    assert.deepEqual(calls, [...signingHeads, "/api/cast", "/api/head"]);
    // A new session must recover the encrypted original without starting
    // over at the now-current head. Only the unresolved case can retry.
    await first.reload();
    assert.equal(await first.locator("html").getAttribute("lang"), "en");
    await delayed.open();
    await first.getByTestId("retry").waitFor();
    await checkOccupied();
    assert.deepEqual(calls, [...signingHeads, "/api/cast", "/api/head", "/api/head"]);
    if (winnerDevice === "second") {
      await tabTo("check-recording");
      await tabTo("retry");
      const replay = await stale(() => first.keyboard.press("Enter"));
      assert(replay === saved, "retry changed the signed submission or expected head");
      assert.deepEqual(calls, [
        ...signingHeads,
        "/api/cast",
        "/api/head",
        "/api/head",
        "/api/cast",
      ]);
      await checkOccupied();
      await compareLocal("occupied");
      // Supply distinct, genuinely witnessed histories on the next public
      // check. The underlying service still holds only the other voter's ballot.
      async function review(
        kind: "pending" | "seen" | "changed",
        row: { root: string; history: Buffer },
        size: number,
      ) {
        await delayed.open();
        await first.route(
          origin + "/api/head",
          (route) =>
            route.fulfill({
              headers: { "cache-control": "no-store" },
              json: { size, root: row.root, history: row.history.toString("base64") },
            }),
          { times: 1 },
        );
        await checkRecord();
        await first.getByTestId("compare-history").waitFor();
        if (kind !== "pending") await first.getByTestId("conflict-" + kind).waitFor();
        await compareLocal(kind, { ...row, size });
      }
      await review("pending", opening, opening.size);
      const later = await admitSaved(recorded.history);
      await review("seen", later, later.position + 1);
      const { reissue, replacement, operators } = election;
      const request = await proposeReissue(pins, opening.history, reissue, replacement.credential);
      const note = Buffer.from(await operators.witness(request.checkpoint));
      const changed = await checkReissue(
        pins,
        opening.history,
        reissue,
        replacement.credential,
        note,
      );
      await review("changed", changed, changed.position + 1);

      // No service baseline. A separately signed copy contains the exact
      // ballot on another branch, so it cannot settle the live recording.
      const independent = await admitSaved(opening.history);
      const observer = observerFixture(pins, independent.history, "2001-01-01T00:00:00Z");
      await delayed.open();
      await first.route(origin + "/api/head", (route) => route.abort(), { times: 1 });
      await checkRecord();
      await first.locator('output[data-check="unavailable"]').waitFor();
      await first.context().setOffline(true);
      const before = networkRequests;
      const writes = await watchRetryWrites(first);
      assert.equal(await first.getByTestId("compare-history").count(), 0);
      await tabTo("check-recording");
      await tabTo("retry");
      await tabTo("observer-options");
      await first.keyboard.press("Enter");
      await tabTo("observer-code");
      const code = first.getByTestId("observer-code");
      await first.keyboard.insertText("0".repeat(64));
      await tabTo("compare-observer");
      await choose(observer.bundle, ".svj");
      await first.getByTestId("observer-unavailable").waitFor();
      await focused("observer-code");
      assert.equal(await code.inputValue(), "");
      assert(await first.getByTestId("check-recording").isVisible());
      // The first tab stop after the heading must identify the actual
      // observer and key even when navigating directly between controls.
      const next = observerFixture(pins, independent.history, observer.collectedAt);
      const current = observerHandout(pins, next, observer);
      const old = current.previous;
      assert(old);
      const approvalFor = (key: typeof observer) => (key === observer ? old : current);
      const fingerprint = first.getByTestId("observer-fingerprint");
      const picker = first.getByTestId("observer-notice");
      type Locale = keyof typeof voterCatalogues;
      async function noticeScreen(
        key: typeof observer,
        locale: Locale,
        phase: "notice" | "observer-file",
      ) {
        const messages = voterCatalogues[locale];
        const approving = phase === "notice";
        const action = first.getByTestId(approving ? "approve-notice" : "compare-observer");
        await action.waitFor();
        assert.equal(await first.locator("html").getAttribute("lang"), locale);
        assert.equal(await first.locator("h1").innerText(), messages[`phase.${phase}`]);
        assert.equal(
          await action.getAttribute("aria-describedby"),
          "notice-details " + (approving ? "notice-trust" : "notice-privacy"),
        );
        assert.deepEqual(await first.locator("#notice-details > *").allInnerTexts(), [
          messages.noticeIdentity,
          key.identity,
          messages.noticeSource,
          key.source,
          messages.observerCode,
          key.code,
          messages.noticeRevision,
          String(approvalFor(key).revision),
        ]);
        assert.equal(
          await first.locator(approving ? "#notice-trust" : "#notice-privacy").innerText(),
          approving ? messages.noticeTrust : messages.observerPrivacy,
        );
        assert(
          await first.getByRole("button", { name: messages.noticeCancel, exact: true }).isVisible(),
        );
        if (approving) {
          assert(
            await first
              .getByRole("button", { name: messages.noticeApprove, exact: true })
              .isVisible(),
          );
          assert.equal(await first.getByTestId("compare-observer").count(), 0);
        } else {
          assert(await first.getByLabel(messages["compare-observer"], { exact: true }).isVisible());
          assert.equal(await first.getByTestId("approve-notice").count(), 0);
        }
        assert.equal(await first.getByTestId("retry").count(), 0);
      }
      async function enterHandout(locale: Locale) {
        await tabTo("compare-observer");
        await tabTo("observer-fingerprint");
        const messages = voterCatalogues[locale];
        assert(await first.getByLabel(messages.noticeFingerprint, { exact: true }).isVisible());
        assert(await first.getByLabel(messages["observer-notice"], { exact: true }).isVisible());
        assert.equal(
          await fingerprint.getAttribute("aria-describedby"),
          "notice-help observer-fingerprint-help",
        );
        assert.equal(await picker.getAttribute("aria-describedby"), "notice-help");
        assert.equal(await first.locator("#notice-help").innerText(), messages.noticeHelp);
      }
      async function selectHandout(digest: string, handout: Buffer) {
        assert.equal(await fingerprint.inputValue(), "");
        await first.keyboard.insertText(digest);
        await tabTo("observer-notice");
        await choose(handout, ".json");
      }
      async function refuseHandout(digest: string, handout: Buffer) {
        await selectHandout(digest, handout);
        await first.locator("#observer-fingerprint:focus").waitFor();
        await focused("observer-fingerprint");
        assert.equal(await fingerprint.inputValue(), "");
        assert.equal(await fingerprint.getAttribute("aria-invalid"), "true");
        assert.equal(await picker.getAttribute("aria-invalid"), "true");
        assert.equal(
          await fingerprint.getAttribute("aria-describedby"),
          "observer-error notice-help observer-fingerprint-help",
        );
        assert.equal(await picker.getAttribute("aria-describedby"), "observer-error notice-help");
        assert.equal(
          await first.getByTestId("observer-unavailable").innerText(),
          voterCatalogues.en.noticeUnavailable,
        );
        assert.equal(await first.getByTestId("approve-notice").count(), 0);
        assert.equal(await first.getByTestId("observer-revision").count(), 0);
      }
      async function reviewNotice(key: typeof observer, locale: Locale, retry = false) {
        if (!retry) await enterHandout(locale);
        const { digest, handout } = approvalFor(key);
        await selectHandout(digest, handout);
        await noticeScreen(key, locale, "notice");
        assert(await first.locator("h1:focus").isVisible());
      }
      async function approveNotice(key: typeof observer, locale: Locale) {
        const prior = choosers;
        await tabTo("approve-notice");
        await first.keyboard.press("Enter");
        await noticeScreen(key, locale, "observer-file");
        assert(await first.locator("h1:focus").isVisible());
        assert.equal(choosers, prior);
      }
      async function cancelNotice() {
        await tabTo("cancel-notice");
        await first.keyboard.press("Enter");
        await focused("observer-code");
        assert.equal(await code.inputValue(), "");
        assert.equal(await first.getByTestId("notice-code").count(), 0);
      }
      await reviewNotice(observer, "en");
      await checkPage(first, "review observer notice");
      await tabTo("approve-notice");
      await tabTo("remember-approval");
      await cancelNotice();

      // The correct digest for another election cannot change scope. A
      // previous approval from this office cannot satisfy its current pin.
      const other = amendedFixture();
      const foreignPins = { definition: other.pin, election: other.election };
      const foreign = observerHandout(foreignPins, observerFixture(foreignPins, other.valid));
      await enterHandout("en");
      await refuseHandout("0".repeat(64), current.handout);
      await refuseHandout(current.digest, old.handout);
      await refuseHandout(foreign.digest, foreign.handout);
      await reviewNotice(observer, "en", true);
      await approveNotice(observer, "en");
      await tabTo("compare-observer");
      await choose(next.bundle, ".svj");
      await first.getByTestId("observer-unavailable").waitFor();
      await focused("observer-code");
      assert.equal(await first.getByTestId("notice-code").count(), 0);
      await reviewNotice(next, "en");
      // Navigate backwards from the review heading to the language switch.
      const back = "Shift+" + tab;
      await first.keyboard.press(back);
      assert(await first.locator("#language-es:focus").isVisible());
      await first.keyboard.press("Enter");
      await noticeScreen(next, "es", "notice");
      await checkPage(first, "Spanish review of a changed observer key");
      await approveNotice(next, "es");
      await checkPage(first, "Spanish one-use observer file selection");
      await tabTo("compare-observer");
      await cancelNotice();
      await reviewNotice(next, "es");
      await approveNotice(next, "es");
      await first.keyboard.press(back);
      await first.keyboard.press(back);
      assert(await first.locator("#language-en:focus").isVisible());
      await first.keyboard.press("Enter");
      await noticeScreen(next, "en", "observer-file");
      await first.keyboard.press(tab);
      assert(await first.locator("#language-es:focus").isVisible());
      await tabTo("compare-observer");
      await choose(next.bundle, ".svj");
      await first.getByTestId("observer-only-exact").waitFor();
      await focused("observer-only");
      assert.equal(await first.getByTestId("observer-revision").innerText(), "2");
      assert(await first.getByTestId("observer-outside-window").isVisible());
      for (const id of [
        "check-recording",
        "retry",
        "receipt",
        "tracker",
        "checkpoint-options",
        "prepare",
        "signature",
        "fork-options",
        "observer-options",
      ])
        assert.equal(await first.getByTestId(id).count(), 0);
      await checkPage(first, "signed observer copy without service");
      await switchLanguage(first, "es", "conflict");
      assert.equal(
        await first.getByTestId("observer-only").innerText(),
        voterCatalogues.es.observerOnlyHeading,
      );
      await first.getByTestId("reset").click();
      await first.getByTestId("assignment").waitFor();
      assert.equal(await first.getByTestId("observer-only").count(), 0);
      assert.equal(await first.getByTestId("observer-revision").count(), 0);
      assert.equal(networkRequests, before);
      assert.deepEqual(await writes.jsonValue(), []);
      await writes.dispose();
      await first.context().setOffline(false);

      // One-use checks leave no reference. Save the genuine first approval
      // and then its signed key change, reopening the assignment each time.
      async function reopenApproval(approval: typeof current) {
        await first.context().setOffline(false);
        await first.reload();
        await delayed.open();
        await first.route(origin + "/api/head", (route) => route.abort(), { times: 1 });
        await checkRecord();
        await first.locator('output[data-check="unavailable"]').waitFor();
        await first.context().setOffline(true);
        await first.getByTestId("observer-options").click();
        await fingerprint.fill(approval.digest);
        await upload(first, "observer-notice", approval.handout);
      }
      for (const [approved, copy] of [
        [old, observer],
        [current, next],
      ] as const) {
        await reopenApproval(approved);
        const remember = first.getByTestId("remember-approval");
        await remember.waitFor();
        if (approved === old) {
          assert.equal(await first.getByTestId("approval-continuity").count(), 0);
          await tabTo("approve-notice");
        } else {
          assert.equal(await first.getByTestId("approve-notice").count(), 0);
          assert.equal(
            await first.getByTestId("approval-continuity").innerText(),
            voterCatalogues.en.noticeNext,
          );
        }
        await tabTo("remember-approval");
        await first.keyboard.press("Enter");
        await first.getByTestId("compare-observer").waitFor();
        await tabTo("compare-observer");
        await choose(copy.bundle, ".svj");
        await first.getByTestId("notice-saved").waitFor();
        assert.equal(
          await first.getByTestId("observer-revision").innerText(),
          String(approved.revision),
        );
        assert.deepEqual(await savedDigest(first), encrypted);
      }
      await reopenApproval(old);
      const warning = first.getByTestId("observer-unavailable");
      assert.equal(await warning.innerText(), voterCatalogues.en["notice.older"]);
      assert.equal(await first.getByTestId("approve-notice").count(), 0);
      await switchLanguage(first, "es", "retry");
      assert.equal(await warning.innerText(), voterCatalogues.es["notice.older"]);
      await first.context().setOffline(false);
      await first.reload();
      await switchLanguage(first, "es", "start");
      await first.getByTestId("approval-settings").click();
      await first.getByTestId("forget-approvals").click();
      assert.equal(
        await first.getByTestId("approval-cleared").innerText(),
        voterCatalogues.es["forget.done"],
      );
      assert.deepEqual(await savedDigest(first), encrypted);
      await reopenApproval(old);
      await first.getByTestId("approve-notice").waitFor();
      assert.equal(await first.getByTestId("approval-continuity").count(), 0);
      await first.context().setOffline(false);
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
    " preserved both interrupted ballots and compared signed histories offline without retrying or issuing a receipt.",
);
