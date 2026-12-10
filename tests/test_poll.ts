// Exercise the terminal, both organizer accounts and the voter using only
// their public interfaces. Private rehearsal files stay in a disposable cwd.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  symlinkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { launchChromium, type Page } from "./browser.ts";
import { checkReceipts } from "./format2-browser-voter.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { virtualPasskey } from "./virtual-passkey.ts";

const postgres = process.argv[2] === "--postgres";
assert.deepEqual(process.argv.slice(2), postgres ? ["--postgres"] : []);
const socket = process.env["SV_POLL_SOCKET"] ?? "";
if (postgres) {
  assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
  assert(lstatSync(socket).isDirectory());
  assert.equal(process.env["SV_POLL_OWNER"], undefined);
}
const browser = await launchChromium(process.env["CHROMIUM"]);
const cwd = mkdtempSync(join(postgres ? socket : tmpdir(), "sv-poll-"));
// Exercise the actual host without the old protocol, control service,
// verifier, fixtures or test oracles in its source tree. The native CLI
// still includes both command families. Reuse it and installed dependencies.
const root = join(cwd, "app");
for (const name of [
  "package.json",
  "remote/fields.ts",
  "remote/sqlite.ts",
  "remote/format2",
  ...(postgres
    ? [
        "deploy/postgres/poll-config.ts",
        "deploy/postgres/poll-store.ts",
        "deploy/postgres/format2.ts",
      ]
    : []),
  ...[
    "server",
    "identity",
    "format2",
    "assignments",
    "review",
    "review-port",
    "lifecycle",
    "approval-store",
    "proposal",
  ].map((x) => "remote/organizer/" + x + ".ts"),
  "scripts/web-notices.ts",
  ...["organizer-review", "assignment", "file-signer", "poll", "voter-assets"].map(
    (x) => "scripts/dev/" + x + ".ts",
  ),
  "build/organizer-review",
  "build/format2-voter",
])
  cpSync(name, join(root, name), {
    recursive: true,
    // The identity service still uses SQLite. The ballot store cannot fall back to it.
    filter: (source) => !postgres || resolve(source) !== resolve("remote/format2/store.ts"),
  });
if (postgres) {
  assert(!existsSync(join(root, "remote/format2/store.ts")));
  symlinkSync(resolve("deploy/node_modules"), join(root, "deploy/node_modules"));
}
mkdirSync(join(root, ".lake/build/bin"), { recursive: true });
for (const name of [".lake/build/bin/safevote", "remote/organizer/node_modules"])
  symlinkSync(resolve(name), join(root, name));
const child = spawn(
  process.execPath,
  [
    join(root, "scripts/dev/organizer-review.ts"),
    "--ephemeral",
    "--vote",
    ...(postgres ? ["--postgres"] : []),
  ],
  {
    cwd,
    timeout: 240000,
    killSignal: "SIGKILL",
  },
);
const exit = once(child, "close");
let emitted = "";
function capture(chunk: Buffer) {
  emitted += chunk.toString();
}
child.stdout.on("data", capture);
child.stderr.on("data", capture);
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
async function expectLine(pattern: RegExp) {
  for (;;) {
    const line = await lines.next();
    assert(!line.done, "poll CLI stopped before " + pattern.source);
    assert(
      !line.value.startsWith("No signature file issued."),
      "CLI did not sign the downloaded request",
    );
    if (pattern.test(line.value)) return line.value;
  }
}
async function valueAfter(label: string) {
  return (await expectLine(new RegExp("^" + label + " "))).slice(label.length).trim();
}
function send(command: string) {
  child.stdin.write(command + "\n");
}

async function register(origin: string) {
  const page = await browser.newPage();
  await virtualPasskey(page);
  await page.goto(origin + "/register");
  await page.getByRole("button", { name: "Create account with a passkey", exact: true }).click();
  await page.getByRole("heading", { name: "Your account code", exact: true }).waitFor();
  const account = await page.locator("code").innerText();
  assert(/^[A-Za-z0-9_-]{43}$/.test(account));
  send(account);
  return { page, account };
}
async function download(page: Page, id: string) {
  const pending = page.waitForEvent("download");
  await page.getByTestId(id).click();
  return pending;
}

try {
  const opening = await expectLine(/http:\/\/localhost:\d+\/register/);
  const origin = /http:\/\/localhost:\d+/.exec(opening)?.[0] ?? "";
  assert(origin);
  const registrar = await register(origin);
  await expectLine(/second account/);
  const operator = await register(origin);
  assert(registrar.account !== operator.account);
  await expectLine(/Open or reload/);
  const admin = registrar.page;
  await admin.bringToFront();
  await admin.goto(origin);
  const title = "Brookside community vote";
  const question = "Should the town open a second library?";
  await admin.getByTestId("field.proposal.title").fill(title);
  await admin.getByTestId("field.proposal.question").fill(question);
  await admin.getByTestId("review.propose").click();
  await admin.getByTestId("review.approve").waitFor();
  const definition = await valueAfter("Election definition");
  const roll = await valueAfter("Voter list");
  const election = await valueAfter("Election code");
  const panel = admin.getByTestId("review.panel");
  assert.deepEqual(await panel.locator("dl code").allTextContents(), [definition, roll, election]);
  const handle = await panel.locator("ol code").first().textContent();
  assert(handle && /^[0-9a-f]{64}$/.test(handle));
  await admin.getByTestId("review.approve").click();
  await admin.getByTestId("review.approved").waitFor();
  send("");
  const site = await valueAfter("Voter site");
  assert.match(site, /^http:\/\/127\.0\.0\.1:\d+$/);
  const voter = await browser.newPage();
  voter.setDefaultTimeout(90000);
  let ballotDatabase: string | undefined;
  async function vote(role: "primary" | "replacement" | "second") {
    if (role !== "primary") send(role);
    const assignment = await valueAfter(
      role === "primary"
        ? "Primary assignment"
        : role === "second"
          ? "Second assignment"
          : "Replacement assignment",
    );
    assert(isAbsolute(assignment));
    if (role === "primary") ballotDatabase = join(dirname(assignment), "test.sqlite");
    assert(ballotDatabase);
    assert.equal(existsSync(ballotDatabase), !postgres);
    await voter.bringToFront();
    await voter.goto(site);
    await voter.getByTestId("assignment").setInputFiles(assignment);
    assert.equal(await voter.getByTestId("question").textContent(), question);
    await voter.getByTestId(role === "primary" ? "yes" : "no").check();
    await voter.getByTestId("review").click();
    await voter.getByTestId("prepare").click();
    const path = join(cwd, role + " request.bin");
    await (await download(voter, "request")).saveAs(path);
    const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
    send(role + " " + path);
    assert.equal(await valueAfter("SHA-256"), digest);
    await expectLine(/type sign to approve/i);
    assert.equal(await voter.getByTestId("request-digest").textContent(), digest);
    send("sign");
    const signature = await valueAfter("Signature file");
    assert(isAbsolute(signature));
    await voter.getByTestId("signature").setInputFiles(signature);
    const tracker = await voter.getByTestId("tracker").textContent();
    assert(tracker && /^[a-f0-9]{64}$/.test(tracker));
    const receipt = readFileSync(await (await download(voter, "receipt")).path());
    assert.deepEqual(parse(receipt.toString()), {
      pin: definition,
      code: election,
      tracker,
      revision: role === "replacement" ? 2 : 1,
    });
    return { tracker, receipt };
  }
  async function operate(page: Page, size: number, target?: string) {
    await page.bringToFront();
    await page.goto(origin);
    const action = page.getByTestId("operation.panel");
    await page.locator('[data-testid="operation.panel"][data-phase="review"]').waitFor();
    const contents = await action.textContent();
    assert(contents?.includes(definition) && contents.includes(election));
    assert.equal(await page.getByTestId("operation.size").textContent(), String(size));
    if (target) assert.equal(await page.getByTestId("operation.target").textContent(), target);
    else assert.equal(await page.getByTestId("operation.target").count(), 0);
    await page.getByTestId("operation.review").click();
    await page.getByTestId("operation.confirm").click();
    await page
      .locator('[data-testid="operation.panel"][data-phase="done"]')
      .waitFor({ timeout: 90000 });
    return readFileSync(await (await download(page, "operation.download")).path());
  }
  function verify(command: string, bytes: Buffer) {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", definition, election],
      bytes,
      4096,
    );
    assert.equal(result.status, 0);
    return fieldsOf(parse(result.stdout.toString()));
  }
  const primary = await vote("primary");
  const history = verify("verify-admissions", await operate(admin, 8, handle));
  assert.equal(history["size"], 9);
  assert.equal(history["replacements"], 1);
  const replacement = await vote("replacement");
  const second = await vote("second");
  const tally = await operate(operator.page, 11);
  const report = verify("verify-disposition", tally);
  assert.equal(report["counted"], 2);
  const contest = fieldsOf(item(itemsOf(report["contests"]), 0));
  const group = fieldsOf(item(itemsOf(contest["groups"]), 0));
  assert.deepEqual(group["totals"], [0, 2]);
  assert.deepEqual(report["ballots"], [
    { position: 7, tracker: primary.tracker, revision: 1, counted: false },
    { position: 9, tracker: replacement.tracker, revision: 2, counted: true },
    { position: 10, tracker: second.tracker, revision: 1, counted: true },
  ]);
  assert.equal(await operator.page.getByTestId("operation.total").textContent(), "2");
  assert.equal(await operator.page.getByTestId("operation.column/1").textContent(), "0");
  assert.equal(await operator.page.getByTestId("operation.column/2").textContent(), "2");
  send("quit");
  assert.equal((await exit)[0], 0);
  if (postgres) {
    assert(ballotDatabase && !existsSync(ballotDatabase));
    // Hand only the verified public dashboard record and its independently
    // approved pins to the post-shutdown replay.
    writeFileSync(join(socket, "browser-pins.txt"), definition + "\n" + election + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    writeFileSync(join(socket, "browser-record.svt"), tally, { flag: "wx", mode: 0o600 });
  }
  assert(!emitted.includes(registrar.account) && !emitted.includes(operator.account));
  for (const url of [site, origin])
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(2000) }), TypeError);
  await checkReceipts(
    browser,
    { definition, election },
    [primary.receipt, replacement.receipt, second.receipt],
    tally,
    ["excluded", "counted", "counted"],
  );
  console.log(
    "Poll CLI: two passkey accounts, three file signatures, replacement, verified count, clean shutdown and offline receipts passed.",
  );
} finally {
  if (child.exitCode === null) child.kill("SIGKILL");
  await exit;
  await browser.close();
  rmSync(cwd, { recursive: true, force: true });
}
