// Exercise the same local-only starter a contributor gets from make dev.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { startDev } from "../scripts/dev/server.ts";
import { auditRecord } from "../remote/evidence.ts";
import { audit } from "../remote/shared.ts";
import type { Browser, JSHandle, Locator, Page } from "playwright-core";
import { checkPage } from "./accessibility.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import {
  envelopeOf,
  fieldsOf,
  item,
  itemsOf,
  parse,
  receiptOf,
  recordRowsOf,
  tallyRow,
  textOf,
} from "./helpers.ts";

const desktop = { width: 1190, height: 850 };
// docs/screenshots/dev-result.png is the “result” capture, taken at this size.
const documented = { width: 1190, height: 1221 };
const question = "Should the library open on Sundays?";
const titles = [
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
  await alert.waitFor();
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
    const box = SafeVoteBox,
      count = SafeVoteCount;
    const register = box.register,
      prepare = box.prepare,
      recount = count.recount,
      send = globalThis.fetch;
    box.register = (password) => {
      begin("register");
      return register(password);
    };
    box.prepare = (...ballot) => {
      begin("prepare");
      return prepare(...ballot);
    };
    count.recount = (...record) => {
      begin("recount");
      return recount(...record);
    };
    globalThis.fetch = (...call) => {
      begin("fetch");
      return send(...call);
    };
    return { painted, started };
  });
}
/** The long calls since the last look, each with the progress text that was on screen when it began. */
const started = (seen: JSHandle<Seen>): Promise<[string, string][]> =>
  seen.evaluate((record) => record.started.splice(0));
/** Whether the page would ask before it is reloaded or closed. */
const guards = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const unload = new Event("beforeunload", { cancelable: true });
    dispatchEvent(unload);
    return unload.defaultPrevented;
  });

const app = await startDev();
const files = mkdtempSync(join(tmpdir(), "sv-dev-downloads-"));
const secret = new URLSearchParams(new URL(app.url).hash.slice(1)).get("session");
assert(secret !== null);
const post = (
  path: string,
  data: unknown,
  token = secret,
  origin = app.origin,
): Promise<Response> =>
  fetch(app.origin + "/api/" + path, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, origin },
    body: JSON.stringify(data),
  });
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
  assert.match(app.url, /^http:\/\/127\.0\.0\.1:\d+\/#session=[A-Za-z0-9_-]{43}$/);
  const landing = await fetch(app.origin);
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert(!(await landing.text()).includes(secret));
  for (const path of [
    "/scripts/dev/server.ts",
    "/api/start",
    "/intake/key.json",
    "/public/result.ndjson",
    "/ui/web/verifier.js?other",
    "/dev/../../package.json",
  ]) {
    assert.equal((await fetch(app.origin + path)).status, 404);
  }
  const hostCheck = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(app.origin, { headers: { host: "forged.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(hostCheck, 403);
  assert.equal((await post("start", "x", "A".repeat(43))).status, 403);
  assert.equal((await post("start", "x", secret, "https://attacker.invalid")).status, 403);
  assert.equal((await post("start", ["sv-key-1", "x", "private"])).status, 400);
  assert.equal((await post("start", "too long".repeat(9000))).status, 413);
  assert.equal((await post("finish", "x")).status, 409);
  assert.deepEqual(readdirSync(app.directory), []);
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
    if (!body || /sv-key-1|PRIVATE KEY|Leave blank|Yes|No|openings|passphrase/.test(body))
      errors.push("private-data");
    sent.push({ path: url.pathname, data: parse(body ?? "null") });
  });
  const mode = process.env["SV_WASM_TEST"];
  const wasm = mode === "1" || mode === "recount";
  let workers = 0;
  page.on("worker", () => workers++);
  page.setDefaultTimeout(wasm ? 90000 : 20000);
  const save = async (name: string, filename: string): Promise<void> => {
    const [file] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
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
        const response = await route.fetch();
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
    .getByText(/^Synthetic election · All operator roles/)
    .waitFor();
  await progress(page, [], "Set up");
  await explains(
    page,
    [/election code identifies/, /voter list holds one key/, /Each guardian proved/],
    /^Who holds a voting key\./,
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
  assert.deepEqual(await started(seen), [
    ["register", "Part 1 of 2. Creating a temporary voting key in this browser…"],
    ["fetch", "Part 2 of 2. Preparing the election keys and checking the configuration with Lean…"],
  ]);
  assert.equal(await page.getByRole("alert").count(), 0, "a new attempt clears the failure");
  assert(await guards(page), "the voting key lives only in this page");
  await progress(page, ["Set up, done"], "Cast");
  await explains(
    page,
    [/accepted exactly the encrypted ballot this browser built/, /signed with the intake key/],
    /^That this ballot is counted\./,
  );
  await inspect(page, "developer ballot");
  assert.deepEqual(
    sent.map(({ path }) => path),
    ["/api/start", "/api/start"],
  );
  assert.match(textOf(item(sent, 1).data), /^[89a-f][0-9a-f]{510}[13579bdf]$/);
  assert.deepEqual(
    readdirSync(join(app.directory, item(readdirSync(app.directory), 0), "voters")),
    [],
  );

  // An unanswered question is reported beside it. Nothing is sent.
  assert(await button(page, "Cast ballot").isEnabled());
  await button(page, "Cast ballot").click();
  assert.equal(await page.locator("#choice-error").innerText(), "Choose one option to continue.");
  assert.equal(await page.getByRole("radiogroup").getAttribute("aria-invalid"), "true");
  assert(
    await page.getByLabel("Yes", { exact: true }).evaluate((el) => el === document.activeElement),
    "focus goes to the first option",
  );
  assert.equal(sent.length, 2);
  await inspect(page, "developer ballot without a choice");
  await page.getByLabel("Yes", { exact: true }).check();
  assert.equal(await page.locator("#choice-error").count(), 0);

  // Exercise real intake failures before letting this packet through. An
  // operational fault during acceptance must not look like a rejected vote.
  const intake = join(app.directory, item(readdirSync(app.directory), 0), "intake");
  const refuse = async (data: unknown, status: number, error: string): Promise<void> => {
    const response = await post("cast", data);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
  };
  async function failedCasts(packet: unknown): Promise<void> {
    const diagnostics: unknown[][] = [];
    const log = mock.method(console, "error", (...args: unknown[]) => {
      diagnostics.push(args);
    });
    try {
      await refuse([envelopeOf(packet)[0], "0".repeat(512)], 422, "cast-rejected");
      const config = join(intake, "election.json");
      const original = readFileSync(config);
      try {
        writeFileSync(
          config,
          JSON.stringify(["00".repeat(32), item(itemsOf(parse(original.toString())), 1)]),
        );
        await refuse(packet, 422, "check-failed");
      } finally {
        writeFileSync(config, original);
      }
      const db = new DatabaseSync(join(intake, "box.sqlite"));
      try {
        db.exec(
          "CREATE TRIGGER fail_cast BEFORE INSERT ON admissions BEGIN SELECT RAISE(ABORT, 'private fault marker'); END",
        );
        await refuse(packet, 500, "rehearsal-failed");
        db.exec("DROP TRIGGER fail_cast");
      } finally {
        db.close();
      }
    } finally {
      log.mock.restore();
    }
    assert.deepEqual(diagnostics, [
      ["SafeVote rehearsal: /api/cast 422 cast-rejected (invalid-voter-signature)"],
      ["SafeVote rehearsal: /api/cast 422 check-failed (election-pin-mismatch)"],
      ["SafeVote rehearsal: /api/cast 500 rehearsal-failed (ERR_SQLITE_ERROR)"],
    ]);
  }

  // A lost acknowledgement must resend the identical encrypted return.
  await page.route(
    "**/api/cast",
    async (route) => {
      await failedCasts(parse(textOf(route.request().postData())));
      const accepted = await route.fetch();
      assert.equal(accepted.status(), 200);
      await route.abort();
    },
    { times: 1 },
  );
  await button(page, "Cast ballot").click();
  await stopped(
    page,
    "silent",
    "The local service did not answer",
    undefined,
    "Nothing answered at this address. See whether make dev is still running in its terminal. If it stopped, run it again and open the new link.",
  );
  assert.deepEqual(await started(seen), [
    ["prepare", "Part 1 of 2. Encrypting the choice and signing the ballot in your browser…"],
    ["fetch", "Part 2 of 2. Checking the proof in Lean and verifying the signed receipt…"],
  ]);
  await sees(
    page,
    "The options are locked. A retry sends the same encrypted ballot again, so a lost reply cannot add a second one.",
  );
  assert(await page.getByLabel("No", { exact: true }).isDisabled());
  await inspect(page, "developer retry");
  await button(page, "Retry same ballot").click();
  await stage(page, "Step 3 of 4 · Replacement ballot " + question);
  assert.deepEqual(sent[2], sent[3]);
  assert.deepEqual(await started(seen), [
    ["fetch", "Part 2 of 2. Checking the proof in Lean and verifying the signed receipt…"],
  ]);
  await progress(page, ["Set up, done", "Cast, done"], "Replace");
  await explains(
    page,
    [/second encrypted ballot from the same key, as revision 2/, /next position in the record/],
    /^Which ballot counts/,
  );
  await page.setViewportSize({ width: 320, height: 740 });
  await inspect(page, "developer replacement");
  await shot("mobile", { width: 320, height: 740 });
  await page.setViewportSize(desktop);

  // An error thrown by the page’s own code is a bug. It is not shown as a failed check.
  await page.evaluate(() => {
    const prepare = SafeVoteBox.prepare;
    SafeVoteBox.prepare = () => {
      SafeVoteBox.prepare = prepare;
      throw new TypeError("rehearsal-bug");
    };
  });
  await page.getByLabel("No", { exact: true }).check();
  const quiet = logged.length;
  await button(page, "Cast replacement").click();
  await stopped(
    page,
    "bug",
    "The rehearsal itself failed",
    "TypeError: rehearsal-bug",
    "The browser console has the stack trace. Start over, and report the line above if it happens again.",
  );
  assert(
    logged.slice(quiet).some((line) => line.includes("rehearsal-bug")),
    "the console keeps what was thrown",
  );
  assert(await page.getByLabel("No", { exact: true }).isEnabled(), "nothing was sealed");
  assert.equal(sent.length, 4);
  await inspect(page, "developer bug");

  // A stopped rehearsal can start again without a trip to the terminal.
  await button(page, "Start over").click();
  await stage(page, "Step 2 of 4 · First ballot " + question);
  assert.equal(await page.getByRole("alert").count(), 0);
  await sees(
    page,
    "After each ballot, the browser checks the service’s signature and matches the receipt to the encrypted ballot it sent.",
  );
  const begun = item(sent, 4);
  assert.equal(begun.path, "/api/start");
  assert.notEqual(begun.data, item(sent, 1).data);
  const electionDir = join(app.directory, item(readdirSync(app.directory), 0));
  await started(seen);
  await page.getByLabel("Yes", { exact: true }).check();
  await button(page, "Cast ballot").click();
  await stage(page, "Step 3 of 4 · Replacement ballot " + question);
  assert(!(await page.getByLabel("Yes", { exact: true }).isChecked()), "a fresh ballot each time");
  await page.getByLabel("No", { exact: true }).check();
  await button(page, "Cast replacement").click();
  await stage(page, "Step 4 of 4 · Close and verify Both ballots were received.");
  await progress(page, ["Set up, done", "Cast, done", "Replace, done"], "Verify");
  await explains(
    page,
    [/each recount the same record/, /superseded and the second counted/, /The check can fail\./],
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

  // A page that merely renders a server assertion would accept this response.
  await tamper((evidence) => {
    fieldsOf(item(itemsOf(evidence["proofs"]), 1))["turnout"] = 2;
  });
  await button(page, "Close and verify").click();
  await stopped(
    page,
    "check",
    "A check failed",
    "recount-mismatch",
    "Lean’s recount and the browser’s recount of the same record disagree, or they do not match the two ballots this page cast.",
  );
  assert.equal(await page.getByText("Original record verified", { exact: true }).count(), 0);
  await inspect(page, "developer failed check");
  // A rule of the browser’s verifier that does not hold is a failed check too, under its own code.
  await tamper((evidence) => {
    const rows = recordRowsOf(textOf(evidence["record"]));
    const [kind, shares] = tallyRow(rows);
    const lines = textOf(evidence["record"]).trimEnd().split("\n").slice(0, -1);
    evidence["record"] = [...lines, JSON.stringify([kind, shares, ["1", "0", "0"]]), ""].join("\n");
  });
  await button(page, "Close and verify").click();
  await stopped(
    page,
    "check",
    "A check failed",
    "wrong-total",
    "The code is the name of the check in the browser’s verifier. Search the repository for it to read the rule.",
  );
  assert.equal(await page.getByText("Original record verified", { exact: true }).count(), 0);
  assert(await guards(page), "a stopped close still holds both receipts");
  await started(seen);

  const beforeRecounts = workers;
  await button(page, "Close and verify").click();
  await stage(page, "Verified by Lean and the browser Only your replacement counted.");
  assert.equal(workers - beforeRecounts, wasm ? 3 : 0, "each Lean recount gets a fresh worker");
  const recounting =
    "Part 2 of 2. Recounting the same record and testing a changed copy in your browser…";
  assert.deepEqual(await started(seen), [
    [
      "fetch",
      "Part 1 of 2. Closing the election, collecting witness signatures and checking the tally with Lean…",
    ],
    ["recount", recounting],
    ["recount", recounting],
    ["recount", recounting],
  ]);
  await page.getByRole("heading", { name: "Changed total rejected", exact: true }).waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  await progress(page, ["Set up, done", "Cast, done", "Replace, done", "Verify, done"], undefined);
  const totals = page.getByRole("table", { name: question, exact: true });
  assert.deepEqual(await totals.getByRole("columnheader").allInnerTexts(), ["Option", "Votes"]);
  assert.deepEqual(await totals.getByRole("rowheader").allInnerTexts(), [
    "Yes",
    "No",
    "Leave blank",
  ]);
  assert.deepEqual(await totals.getByRole("cell").allInnerTexts(), ["0", "1", "0"]);
  assert.deepEqual(await page.locator(".tag").allInnerTexts(), ["Superseded", "Counted"]);
  assert(!(await guards(page)), "the result can be left");
  await inspect(page, "developer evidence");
  await shot("result", documented);
  assert.deepEqual(
    sent.map(({ path }) => path),
    [
      "/api/start",
      "/api/start",
      "/api/cast",
      "/api/cast",
      "/api/start",
      "/api/cast",
      "/api/cast",
      "/api/finish",
      "/api/finish",
      "/api/finish",
      "/api/finish",
      "/api/finish",
      "/api/finish",
      "/api/finish",
    ],
  );
  const pin = textOf(item(sent, -1).data);
  assert.match(pin, /^[a-f0-9]{64}$/);
  const replacement = item(sent, 6);
  for (const [i, cast] of [item(sent, 5), replacement].entries()) {
    const [body, signature] = envelopeOf(cast.data);
    assert.equal(body[0], begun.data);
    assert.equal(body[1], String(i + 1));
    assert.match(signature, /^[a-f0-9]{512}$/);
  }
  // The election code is shown under that name, and the verifier command carries it.
  await page.locator("summary", { hasText: "Election code" }).click();
  await page.locator("summary", { hasText: "Run the Lean verifier" }).click();
  await sees(page, pin);
  await sees(page, ".lake/build/bin/safevote recount " + pin + " < original.ndjson");
  await sees(
    page,
    "The original record prints its totals. The changed copy prints the error wrong-total and exits with a failure status.",
  );
  await inspect(page, "developer files");
  await save("Save receipt 1", "first.json");
  await save("Save receipt 2", "second.json");
  await save("Download original record", "original.ndjson");
  await save("Download changed copy", "changed.ndjson");
  const original = join(files, "original.ndjson");
  const trackers = await page.locator(".tracker code").allInnerTexts();
  for (const [i, [name, expected]] of (
    [
      ["first", "superseded"],
      ["second", "counted"],
    ] as const
  ).entries()) {
    const receipt = parse(readFileSync(join(files, name + ".json"), "utf8"));
    const { result } = await auditRecord(pin, original, receipt);
    assert.deepEqual(result.totals, [0, 1, 0]);
    assert.equal(result.receipt, expected);
    assert.equal(trackers[i], receiptOf(receipt)[3], "each receipt shows its tracker");
  }
  assert.deepEqual(await page.locator(".tracker span").allInnerTexts(), ["Tracker", "Tracker"]);
  assert.throws(() => audit("recount", pin, join(files, "changed.ndjson")), /wrong-total/);
  assert.equal((await post("cast", replacement.data)).status, 409);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  await button(page, "Start another rehearsal").click();
  await stage(page, "Step 2 of 4 · First ballot " + question);
  assert(!existsSync(electionDir));
  assert.equal(readdirSync(app.directory).length, 1);
  assert.notEqual(item(sent, -1).data, begun.data);
  assert.equal(await page.getByText("Superseded", { exact: true }).count(), 0);
  assert.equal((await post("cast", replacement.data)).status, 400);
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
    "Developer rehearsal, three kinds of failure, encrypted retry, replacement, two recounts and changed-total rejection passed.",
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
  assert(!existsSync(app.directory));
}
