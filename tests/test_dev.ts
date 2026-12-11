// Exercise the same local-only starter a contributor gets from make dev.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { en } from "../ui/i18n/locales/en/dev.ts";
import { fileURLToPath } from "node:url";
import { startDev, type DevOptions } from "../scripts/dev/server.ts";
import type { Browser, JSHandle, Locator, Page } from "playwright-core";
import { checkPage } from "./accessibility.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";

const desktop = { width: 1190, height: 850 };
// docs/screenshots/dev-result.png is the “result” capture, taken at this size.
const documented = { width: 1190, height: 1221 };
const question = "Should the library open on Sundays?";
const titles = [
  "Ballot preparation stopped",
  "A check failed",
  "The local service did not answer",
  "The local service refused the request",
  "The local service failed",
  "The rehearsal itself failed",
];

const button = (page: Page, name: string): Locator =>
  page.getByRole("button", { name, exact: true });
const sees = (page: Page, text: string): Promise<void> =>
  page.getByText(text, { exact: true }).waitFor();
async function focusOn(page: Page, id: string, what: string): Promise<void> {
  await page
    .waitForFunction((wanted) => document.activeElement?.id === wanted, id)
    .catch(() => assert.fail(what + ": focus is not on #" + id));
}
/** A new step: its heading names it, step label included, and takes focus. */
async function stage(page: Page, name: string): Promise<void> {
  await page.getByRole("heading", { level: 2, name, exact: true }).waitFor();
  await focusOn(page, "stage", "arriving at “" + name + "”");
}
/**
 * A stopped step. One alert says which kind of failure it was, shows the
 * literal code and takes focus. No other kind of failure is named on the page.
 */
async function stopped(
  page: Page,
  kind: string,
  title: string,
  code: string | undefined,
  detail: string,
): Promise<void> {
  const alert = page.getByRole("alert", { name: title, exact: true });
  await page.getByRole("alert").waitFor();
  assert.equal(await alert.count(), 1, "unexpected failure instead of " + title);

  assert.equal(await alert.getAttribute("data-kind"), kind);
  assert.deepEqual(await alert.locator("code").allInnerTexts(), code === undefined ? [] : [code]);
  await alert.getByText(detail, { exact: true }).waitFor();
  await focusOn(page, "failure-title", "the failure “" + title + "”");
  for (const other of titles)
    assert.equal(
      await page.getByText(other, { exact: true }).count(),
      Number(other === title),
      "“" + other + "” beside “" + title + "”",
    );
}
/** What the step in view proves, as a list, and where its checks stop. */
async function explains(page: Page, points: RegExp[], limits: RegExp): Promise<void> {
  const proof = page.locator("section", {
    has: page.getByRole("heading", { level: 3, name: "What this step proves", exact: true }),
  });
  const listed = await proof.getByRole("listitem").allInnerTexts();
  assert.equal(listed.length, points.length, "one point for each thing the step proves");
  for (const [i, point] of points.entries()) assert.match(item(listed, i), point);
  const beyond = proof.getByRole("heading", {
    level: 3,
    name: "What it does not prove",
    exact: true,
  });
  await beyond.waitFor();
  assert.match(await proof.locator("p").innerText(), limits);
}
/** What a screen reader hears for the four steps, and which one is current. */
async function progress(page: Page, done: string[], current: string | undefined): Promise<void> {
  const flow = page.getByRole("list", { name: "Rehearsal progress", exact: true });
  assert.deepEqual(await flow.locator(".sr-only").allInnerTexts(), done);
  const now = flow.locator("[aria-current=step]");
  if (current === undefined) assert.equal(await now.count(), 0);
  else assert.match(await now.innerText(), new RegExp(current + "$"));
}
/** Accessibility rules when asked for, then target sizes, control names and reflow at 320 px. */
async function inspect(page: Page, screen: string): Promise<void> {
  // A colour that is still changing after a click is not the one a person ends up reading.
  await page.evaluate(async () => {
    const changing = document.getAnimations().filter((a) => a instanceof CSSTransition);
    await Promise.allSettled(changing.map((a) => a.finished));
  });
  await checkPage(page, screen);
  const found = await page.evaluate(() => ({
    small: [
      ...document.querySelectorAll<HTMLElement>("button, summary, a[href], [data-slot=choice]"),
    ]
      .filter((el) => el.getClientRects().length > 0)
      .flatMap((el) => {
        const box = el.getBoundingClientRect();
        if (box.width >= 44 && box.height >= 44) return [];
        const name = el.innerText.trim().slice(0, 40) || el.tagName;
        return [`${name} ${Math.round(box.width)}x${Math.round(box.height)}`];
      }),
    // A control named by an attribute can disagree with the label a person sees.
    renamed: [...document.querySelectorAll("button, summary, a, input, label")]
      .filter((el) => el.hasAttribute("aria-label") || el.hasAttribute("title"))
      .map((el) => el.outerHTML.slice(0, 80)),
    words: document.body.innerText,
  }));
  assert.deepEqual(found.small, [], screen + ": targets under 44 px");
  assert.deepEqual(found.renamed, [], screen + ": a control’s name is not its visible label");
  // The glossary retired this word. New writing says “election code”.
  assert.doesNotMatch(found.words, /fingerprint/i, screen);
  const size = page.viewportSize();
  assert(size);
  await page.setViewportSize({ width: 320, height: size.height });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    screen + " reflows at 320 px",
  );
  await page.setViewportSize(size);
}

type Seen = { painted: string[]; started: [call: string, painted: string][] };
/**
 * Records what the progress line shows in each painted frame, and what a person
 * could see when each long call began. A message set without yielding a frame
 * is never recorded as painted.
 */
function observe(page: Page): Promise<JSHandle<Seen>> {
  return page.evaluateHandle((): Seen => {
    const painted: string[] = [],
      started: [string, string][] = [];
    const live = document.querySelector("[data-slot=progress]");
    const frame = (): void => {
      const text = live?.textContent ?? "";
      if (text !== (painted.at(-1) ?? "")) painted.push(text);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const begin = (call: string): void => {
      started.push([call, painted.at(-1) ?? ""]);
    };
    const NativeWorker = globalThis.Worker;
    globalThis.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof NativeWorker>) {
        begin("worker");
        super(...args);
      }
    };
    const send = globalThis.fetch;
    globalThis.fetch = (...call) => {
      const target = call[0];
      const path = new URL(target instanceof Request ? target.url : target, location.href).pathname;
      if (path.startsWith("/api/")) begin(path);
      return send(...call);
    };
    return { painted, started };
  });
}
/** The long calls since the last look, each with the progress text that was on screen when it began. */
const started = (seen: JSHandle<Seen>): Promise<[string, string][]> =>
  seen.evaluate((record) => record.started.splice(0));
async function checkProgress(
  seen: JSHandle<Seen>,
  requests: string[],
  expected: string,
): Promise<void> {
  const calls = await started(seen);
  assert.deepEqual(
    calls.filter(([path]) => path.startsWith("/api/")).map(([path]) => path),
    requests,
  );
  for (const [action, label] of calls)
    assert.equal(label, expected, action + " started before its progress was painted");
}

const guards = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const unload = new Event("beforeunload", { cancelable: true });
    dispatchEvent(unload);
    return unload.defaultPrevented;
  });

/** Only the declared public envelopes cross the local service boundary. */
function requestShape(path: string, raw: unknown): void {
  const data = fieldsOf(raw);
  const allowed: Record<string, string[]> = {
    "/api/start": [],
    "/api/sign": ["definition", "message", "revision"],
    "/api/cast": ["definition", "head", "submission"],
    "/api/replace": ["definition", "head"],
    "/api/finish": ["definition", "head"],
  };
  assert.deepEqual(Object.keys(data).toSorted(), allowed[path], path + " public fields");
  if (path === "/api/start") return;
  assert.match(textOf(data["definition"]), /^[a-f0-9]{64}$/);
  if (path !== "/api/sign") {
    const head = fieldsOf(data["head"]);
    assert.deepEqual(Object.keys(head).toSorted(), ["root", "size"]);
    assert.match(textOf(head["root"]), /^[a-f0-9]{64}$/);
    assert(Number.isSafeInteger(head["size"]));
  }
  if (path === "/api/sign" || path === "/api/cast") {
    const signed = path === "/api/sign";
    const encoded = textOf(data[signed ? "message" : "submission"]);
    const bytes = Buffer.from(encoded, "base64");
    assert.equal(bytes.toString("base64"), encoded);
    assert(bytes.subarray(0, signed ? 7 : 4).equals(Buffer.from(signed ? "sv2/id\0" : "SVB1")));
    if (signed) assert(data["revision"] === 1 || data["revision"] === 2);
  }
}

function disposition(pin: string, code: string, input: Buffer, refusal = false): string {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-disposition", "test", pin, code],
    input,
  );
  if (child.error) throw child.error;
  const text = child.stdout.toString().trim();
  assert.equal(child.status, refusal ? 1 : 0, text.slice(0, 150));
  return text;
}

export async function runDevBrowser(options: DevOptions = {}): Promise<void> {
  const app = await startDev(options);
  const files = mkdtempSync(join(tmpdir(), "sv-dev-downloads-"));
  const secret = new URLSearchParams(new URL(app.url).hash.slice(1)).get("session");
  assert(secret !== null);
  const shot = async (name: string, size = desktop): Promise<void> => {
    const folder = process.env["SV_SCREENSHOTS"];
    if (!opened || !folder) return;
    const before = opened.viewportSize() ?? desktop;
    await opened.setViewportSize(size);
    // A capture in the same frame as a resize can show the old surface tiled.
    await opened.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        }),
    );
    await opened.screenshot({ path: join(folder, "dev-" + name + ".png"), fullPage: true });
    await opened.setViewportSize(before);
  };
  // The catch and finally blocks below reach the browser and its page through these.
  let browser: Browser | undefined, opened: Page | undefined;
  try {
    browser = await launchBrowser(process.env["CHROMIUM"]);
    const context = await browser.newContext({ viewport: desktop, acceptDownloads: true });
    const page = await context.newPage();
    opened = page;
    const errors: string[] = [],
      logged: string[] = [],
      dialogs: string[] = [],
      sent: { path: string; data: unknown }[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") logged.push(message.text());
    });
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.protocol === "blob:") return;
      if (url.origin !== app.origin || url.search || url.hash || req.url().includes(secret))
        errors.push("unexpected-url");
      if (req.method() !== "POST") return;
      const body = req.postData();
      if (
        !body ||
        /PRIVATE KEY|Leave blank|"(?:Yes|No|yes|no|openings|passphrase|choices|seed|marks)"/.test(
          body,
        )
      )
        errors.push("private-data");
      sent.push({ path: url.pathname, data: parse(body ?? "null") });
    });
    let workers = 0;
    page.on("worker", () => workers++);
    page.setDefaultTimeout(180000);
    const save = async (name: string, filename: string): Promise<void> => {
      const [file] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
      assert.equal(file.suggestedFilename(), filename);
      await file.saveAs(join(files, filename));
    };
    /** The next request to this route gets a made-up answer and never reaches the service. */
    const answer = async (path: string, status: number, error: string): Promise<void> => {
      await page.route("**/api/" + path, (route) => route.fulfill({ status, json: { error } }), {
        times: 1,
      });
    };
    /** The next reply of the close is edited on its way to the page. */
    const tamper = async (edit: (evidence: Record<string, unknown>) => void): Promise<void> => {
      await page.route(
        "**/api/finish",
        async (route) => {
          const response = await route.fetch({ timeout: 180000 });
          const json = fieldsOf(await response.json());
          edit(json);
          await route.fulfill({ response, json });
        },
        { times: 1 },
      );
    };

    // Without the private link the page says how to get it, and why a reload lands here.
    await page.goto(app.origin);
    await page
      .getByRole("heading", { level: 2, name: "Open the private link", exact: true })
      .waitFor();
    await sees(
      page,
      "This page keeps no copy of the link. After a reload, open it from the terminal again.",
    );
    await inspect(page, "developer link");

    await page.goto(app.url);
    await page
      .getByRole("heading", { level: 2, name: "Step 1 of 4 · Set up One voter, two receipts" })
      .waitFor();
    assert.equal(page.url(), app.origin + "/");
    assert.equal(await page.title(), "SafeVote · Local rehearsal");
    const banner = page.getByRole("banner");
    for (const text of ["SafeVote", "Developer rehearsal", "Local only"])
      await banner.getByText(text, { exact: true }).waitFor();
    await page
      .getByRole("contentinfo")
      .getByText(/^Synthetic election · This computer simulates/)
      .waitFor();
    await progress(page, [], "Set up");
    await explains(
      page,
      [/election code ties/, /voter list includes/, /checks the guardians’ proofs/],
      /^Voter identity or ballot secrecy\./,
    );
    assert(!(await guards(page)), "nothing to lose before the rehearsal starts");
    await inspect(page, "developer start");
    await shot("start");

    // A service that fails is not a failed check. The page names the status and the code.
    await answer("start", 500, "rehearsal-failed");
    await button(page, "Start rehearsal").click();
    await stopped(
      page,
      "crashed",
      "The local service failed",
      "HTTP 500 · rehearsal-failed",
      "The service could not complete this step. Look at the terminal that runs make dev.",
    );
    assert.equal(await button(page, "Start over").count(), 0, "the first step is its own restart");
    await inspect(page, "developer service failure");

    // Each part of a step is on screen before its work begins.
    const seen = await observe(page);
    await button(page, "Start rehearsal").click();
    await stage(page, "Step 2 of 4 · First ballot " + question);
    await checkProgress(seen, ["/api/start"], en["progress.election"]);
    assert.equal(await page.getByRole("alert").count(), 0, "a new attempt clears the failure");
    assert(await guards(page), "the active rehearsal cannot be resumed on reload");
    await progress(page, ["Set up, done"], "Cast");
    await explains(
      page,
      [/exact tracker it saved/, /checks the signatures on the election record/],
      /^That this ballot is counted\./,
    );
    await inspect(page, "developer ballot");
    assert.deepEqual(
      sent.map(({ path }) => path),
      ["/api/start", "/api/start"],
    );
    assert.deepEqual(item(sent, 1).data, {});

    // An unanswered question is reported beside it. Nothing is sent.
    assert(await button(page, "Cast ballot").isEnabled());
    await button(page, "Cast ballot").click();
    assert.equal(await page.locator("#choice-error").innerText(), "Choose one option to continue.");
    assert.equal(await page.getByRole("radiogroup").getAttribute("aria-invalid"), "true");
    assert(
      await page
        .getByRole("radio")
        .first()
        .evaluate((el) => el === document.activeElement),
      "focus goes to the first option",
    );
    assert.equal(sent.length, 2);
    await inspect(page, "developer ballot without a choice");
    await page.getByLabel("Yes", { exact: true }).check();
    assert.equal(await page.locator("#choice-error").count(), 0);

    // Exercise the real worker's lifecycle guard before it can request a signature.
    await page.evaluate(() => {
      const Saved = globalThis.Worker;
      globalThis.Worker = class extends Saved {
        constructor(...args: ConstructorParameters<typeof Saved>) {
          super(...args);
          globalThis.Worker = Saved;
          queueMicrotask(() => document.dispatchEvent(new Event("freeze")));
        }
      };
    });
    await button(page, "Cast ballot").click();
    await stopped(
      page,
      "cancelled",
      "Ballot preparation stopped",
      undefined,
      en["failure.cancelled.detail"],
    );
    assert.equal(sent.length, 2);
    await checkProgress(seen, [], en["progress.cast"]);
    await inspect(page, "developer interrupted preparation");

    // Lose the acknowledgement after the real service accepts the vote.
    // Intercept fetch only. A pending WebKit network route can also stall
    // the local blob worker that must create the packet before this POST.
    const accepted = page.waitForResponse("**/api/cast");
    await page.evaluate(() => {
      const send = globalThis.fetch;
      globalThis.fetch = async (...call) => {
        const target = call[0];
        const path = new URL(target instanceof Request ? target.url : target, location.href)
          .pathname;
        if (path !== "/api/cast") return send(...call);
        globalThis.fetch = send;
        const reply = await send(...call);
        await reply.arrayBuffer();
        throw new TypeError("lost-acknowledgement");
      };
    });
    await button(page, "Cast ballot").click();
    await stopped(
      page,
      "silent",
      "The local service did not answer",
      undefined,
      "Nothing answered at this address. See whether make dev is still running in its terminal. If it stopped, run it again and open the new link.",
    );
    assert.equal((await accepted).status(), 200);
    await checkProgress(seen, ["/api/sign", "/api/cast"], en["progress.cast"]);
    await sees(
      page,
      "The options are locked. A retry sends the same encrypted ballot again, so a lost reply cannot add a second one.",
    );
    assert(await page.getByLabel("No", { exact: true }).isDisabled());
    await inspect(page, "developer retry");
    await button(page, "Retry same ballot").click();
    await stage(page, "Step 3 of 4 · Replacement ballot " + question);
    const retried = sent.filter((r) => r.path === "/api/cast");
    assert.equal(retried.length, 2);
    assert.deepEqual(
      retried[0],
      retried[1],
      "retry reuses the exact signed packet and original head",
    );
    await checkProgress(seen, ["/api/cast"], en["progress.retry"]);
    await progress(page, ["Set up, done", "Cast, done"], "Replace");
    await explains(
      page,
      [/signed key change for the same registration/, /recorded as revision 2/],
      /^Which ballot counts/,
    );
    await page.setViewportSize({ width: 320, height: 740 });
    await inspect(page, "developer replacement");
    await shot("mobile", { width: 320, height: 740 });
    await page.setViewportSize(desktop);

    // An error thrown by the page’s own code is a bug. It is not shown as a failed check.
    await page.evaluate(() => {
      const source = globalThis.crypto;
      Object.defineProperty(source, "getRandomValues", {
        configurable: true,
        value: () => {
          Reflect.deleteProperty(source, "getRandomValues");
          throw new TypeError("rehearsal-bug");
        },
      });
    });
    await page.getByLabel("No", { exact: true }).check();
    const quiet = logged.length;
    await button(page, "Cast replacement").click();
    await stopped(
      page,
      "bug",
      "The rehearsal itself failed",
      "TypeError",
      "Start over. If this happens again, report the step and error type without sharing the private link or your choices.",
    );
    assert(
      !logged.slice(quiet).some((line) => line.includes("rehearsal-bug")),
      "a failure never logs details from private ballot preparation",
    );
    assert(await page.getByLabel("No", { exact: true }).isEnabled(), "nothing was sealed");
    assert.equal(sent.filter((r) => r.path === "/api/sign").length, 1);
    await inspect(page, "developer bug");

    // A stopped rehearsal can start again without a trip to the terminal.
    const restarted = page.waitForResponse("**/api/start");
    await button(page, "Start over").click();
    await stage(page, "Step 2 of 4 · First ballot " + question);
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal(item(sent, -1).path, "/api/start");
    const secondRun = sent.length;
    const election = fieldsOf(await (await restarted).json());
    const pins = fieldsOf(election["pins"]);
    const pin = textOf(pins["definition"]);
    const code = textOf(pins["election"]);
    assert.notEqual(pin, fieldsOf(item(sent, 2).data)["definition"]);
    await started(seen);
    await page.getByLabel("Yes", { exact: true }).check();
    await button(page, "Cast ballot").click();
    await stage(page, "Step 3 of 4 · Replacement ballot " + question);
    await checkProgress(seen, ["/api/sign", "/api/cast"], en["progress.cast"]);
    assert(
      !(await page.getByLabel("Yes", { exact: true }).isChecked()),
      "a fresh ballot each time",
    );
    await page.getByLabel("No", { exact: true }).check();
    await button(page, "Cast replacement").click();
    await stage(page, "Step 4 of 4 · Close and verify Both ballots were received.");
    await checkProgress(seen, ["/api/replace", "/api/sign", "/api/cast"], en["progress.replace"]);
    await progress(page, ["Set up, done", "Cast, done", "Replace, done"], "Verify");
    await explains(
      page,
      [/checks the signed record/, /superseded and the second counted/, /rejects the changed copy/],
      /^That the operators are independent\./,
    );
    assert.deepEqual(await page.locator(".tag").allInnerTexts(), ["Received", "Received"]);
    await inspect(page, "developer close");
    await started(seen);

    // A refusal names the service’s own reason. An unlisted reason still reads as a refusal.
    await answer("finish", 409, "busy");
    await button(page, "Close and verify").click();
    await stopped(
      page,
      "refused",
      "The local service refused the request",
      "HTTP 409 · busy",
      "The service is still working on an earlier request. Wait a moment and try the step again.",
    );
    await inspect(page, "developer refusal");
    await answer("finish", 400, "made-up-reason");
    await button(page, "Close and verify").click();
    await stopped(
      page,
      "refused",
      "The local service refused the request",
      "HTTP 400 · made-up-reason",
      "The code is the service’s reason. Search the repository for it to read the rule.",
    );

    await answer("finish", 422, "check-failed");
    await button(page, "Close and verify").click();
    await stopped(
      page,
      "refused",
      "The local service refused the request",
      "HTTP 422 · check-failed",
      "The local service found a problem with the election evidence. Do not rely on this result. Check the reason in the terminal.",
    );

    // Something in between can answer for the service, without its code or its JSON.
    await page.route(
      "**/api/finish",
      (route) =>
        route.fulfill({ status: 502, contentType: "text/html", body: "<h1>Bad gateway</h1>" }),
      { times: 1 },
    );
    await button(page, "Close and verify").click();
    await stopped(
      page,
      "crashed",
      "The local service failed",
      "HTTP 502",
      "The service could not complete this step. Look at the terminal that runs make dev.",
    );

    // An HTTP success with invalid binary evidence is a browser verification failure.
    await tamper((reply) => {
      reply["tally"] = Buffer.from("SVT1").toString("base64");
    });
    await button(page, "Close and verify").click();
    await stopped(
      page,
      "check",
      "A check failed",
      "invalid-wire",
      "The code is the name of the check in the browser’s verifier. Search the repository for it to read the rule.",
    );
    assert.equal(await page.getByText("Original record verified", { exact: true }).count(), 0);
    await inspect(page, "developer failed check");
    let submitted: Buffer | undefined;
    await tamper((reply) => {
      const packet = Buffer.from(textOf(reply["tally"]), "base64");
      submitted = Buffer.from(packet);
      packet[packet.length - 1] = packet.readUInt8(packet.length - 1) ^ 1;
      reply["tally"] = packet.toString("base64");
    });
    await button(page, "Close and verify").click();
    await stopped(
      page,
      "check",
      "A check failed",
      "row.body-digest",
      "The code is the name of the check in the browser’s verifier. Search the repository for it to read the rule.",
    );
    assert.equal(await page.getByText("Original record verified", { exact: true }).count(), 0);
    assert(await guards(page), "a stopped close still holds both receipts");
    await started(seen);

    const beforeRecounts = workers;
    await button(page, "Close and verify").click();
    await stage(page, "Verified by Lean in your browser Only your replacement counted.");
    assert.equal(
      workers - beforeRecounts,
      4,
      "the public recount, both private receipt lookups and the altered record each get a fresh worker",
    );
    await checkProgress(seen, ["/api/finish"], en["progress.close"]);
    await page.getByRole("heading", { name: "Changed record rejected", exact: true }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    await progress(
      page,
      ["Set up, done", "Cast, done", "Replace, done", "Verify, done"],
      undefined,
    );
    const totals = page.getByRole("table", { name: question, exact: true });
    assert.deepEqual(await totals.getByRole("columnheader").allInnerTexts(), ["Option", "Votes"]);
    assert.deepEqual(await totals.getByRole("rowheader").allInnerTexts(), [
      "No",
      "Yes",
      "Leave blank",
    ]);
    assert.deepEqual(await totals.getByRole("cell").allInnerTexts(), ["1", "0", "0"]);
    assert.deepEqual(await page.locator(".tag").allInnerTexts(), ["Superseded", "Counted"]);
    assert(!(await guards(page)), "the result can be left");
    await inspect(page, "developer evidence");
    await shot("result", documented);
    for (const { path, data } of sent) requestShape(path, data);
    const completed = sent.slice(secondRun);
    assert.deepEqual(
      completed.filter((r) => r.path !== "/api/finish").map((r) => r.path),
      ["/api/sign", "/api/cast", "/api/replace", "/api/sign", "/api/cast"],
    );
    const closes = completed.filter((r) => r.path === "/api/finish");
    assert.equal(closes.length, 7);
    for (const request of closes) assert.deepEqual(request, closes[0]);
    for (const request of completed) assert.equal(fieldsOf(request.data)["definition"], pin);
    assert.deepEqual(
      completed.filter((r) => r.path === "/api/sign").map((r) => fieldsOf(r.data)["revision"]),
      [1, 2],
    );
    assert.deepEqual(
      completed
        .slice(0, 6)
        .filter((r) => r.path !== "/api/sign")
        .map((r) => fieldsOf(fieldsOf(r.data)["head"])["size"]),
      [7, 8, 9, 10],
    );
    // The election code is shown under that name, and the verifier command carries it.
    await page.locator("summary", { hasText: "Election code" }).click();
    await page.locator("summary", { hasText: "Run the Lean verifier" }).click();
    await sees(page, code);
    await sees(page, pin);
    await sees(
      page,
      ".lake/build/bin/safevote verify-disposition test " + pin + " " + code + " < original.svt",
    );
    await inspect(page, "developer files");
    await save("Save receipt 1", "receipt-1.json");
    await save("Save receipt 2", "receipt-2.json");
    await save("Download original record", "original.svt");
    await save("Download changed copy", "changed.svt");
    const original = readFileSync(join(files, "original.svt"));
    assert(
      submitted && original.equals(submitted),
      "close retries returned the same witnessed tally",
    );
    const changed = readFileSync(join(files, "changed.svt"));
    assert.equal(changed.length, original.length);
    assert.equal(changed.filter((b, i) => b !== original[i]).length, 1);
    assert.equal(disposition(pin, code, changed, true), "refuse row.body-digest");
    const report = fieldsOf(parse(disposition(pin, code, original)));
    assert.equal(report["counted"], 1);
    const ballots = itemsOf(report["ballots"]);
    assert.equal(ballots.length, 2);
    const trackers = await page.locator(".tracker code").allInnerTexts();
    for (const [i, at] of [7, 9].entries()) {
      const receipt = fieldsOf(
        parse(readFileSync(join(files, "receipt-" + (i + 1) + ".json"), "utf8")),
      );
      const tracker = textOf(receipt["tracker"]);
      assert.match(tracker, /^[a-f0-9]{64}$/);
      assert.deepEqual(receipt, { pin, code, revision: i + 1, tracker });
      assert.deepEqual(item(ballots, i), {
        position: at,
        revision: i + 1,
        tracker,
        counted: i === 1,
      });
      assert.equal(trackers[i], tracker, "each receipt shows its tracker");
    }
    assert.deepEqual(await page.locator(".tracker span").allInnerTexts(), ["Tracker", "Tracker"]);
    assert.deepEqual(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      [0, 0],
    );
    const again = page.waitForResponse("**/api/start");
    await button(page, "Start another rehearsal").click();
    await stage(page, "Step 2 of 4 · First ballot " + question);
    const nextPins = fieldsOf(fieldsOf(await (await again).json())["pins"]);
    assert.notEqual(nextPins["definition"], pin);
    assert.notEqual(nextPins["election"], code);
    assert.equal(await page.getByText("Superseded", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, [], "the page asks nothing through a browser dialog");

    // A real reload asks first. Chromium is the engine whose headless build shows the question.
    if (chosenEngine() === "chromium") {
      await page.getByLabel("Yes", { exact: true }).check();
      const asked = page.waitForEvent("dialog");
      // The person stays, so this reload never completes. It ends when the page is closed.
      const reload = page.reload().catch(() => null);
      assert.equal((await asked).type(), "beforeunload");
      assert(await page.getByLabel("Yes", { exact: true }).isChecked(), "staying keeps the ballot");
      await page.close();
      await reload;
      opened = undefined;
    }
    console.log(
      "Developer rehearsal, service failures, encrypted retry, key replacement, verified dispositions and tamper rejection passed.",
    );
  } catch (error) {
    if (opened) {
      console.error((await opened.locator("body").innerText()).slice(0, 900));
      await shot("failure");
    }
    throw error;
  } finally {
    await browser?.close();
    await app.close();
    await app.close();
    rmSync(files, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runDevBrowser();
