// Run the same terminal prompts and dashboard used by make review-election.
// Keep all identity, enrollment and journal data inside a disposable workspace.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { es } from "../ui/i18n/locales/es/organizer.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { checkPage } from "./accessibility.ts";
import { installRegistrationJSON, virtualPasskey } from "./virtual-passkey.ts";
import { parse, fieldsOf, item } from "./helpers.ts";
import { freshHistory } from "./fresh-recording.ts";
import { cbor } from "./results-export-fixture.ts";
import { decode } from "./reference/cbor.ts";

// Change two of the form defaults so the review must preserve each pairing.
const voters = [
  { handle: "14".repeat(32), style: "west" },
  { handle: "2a".repeat(32), style: "east" },
  { handle: "bc".repeat(32), style: "west" },
];
const file = "approved voters.txt";
const roster =
  "safevote-test-roster-v1\n" +
  voters.map(({ handle, style }) => handle + " " + style + "\n").join("");
const rosterDigest = hash("sha256", roster);
const registrar = generateKeyPairSync("ed25519");
const { x } = registrar.publicKey.export({ format: "jwk" });
assert(x);
const issuer = Buffer.from(x, "base64url").toString("hex");
const reference = hash("sha256", "Brookside election reference");
const revision = 37;
const browser = await launchBrowser(process.env["CHROMIUM"]);

type Profile = "ordinary" | "mixed" | "open";

function startReview(supplied: boolean, profile: Profile) {
  const cwd = mkdtempSync(join(tmpdir(), "sv-organizer-review-"));
  const args = [resolve("scripts/dev/organizer-review.ts"), "--ephemeral"];
  if (profile === "mixed") args.push("--allow-mixed-test");
  if (profile === "open") args.push("--allow-open-tally");
  if (supplied) args.push("--signed-roster");
  const child = spawn(process.execPath, args, {
    cwd,
    timeout: 180000,
  });
  const exit = once(child, "close");
  const terminal: Buffer[] = [];
  function captureOutput(chunk: Buffer) {
    terminal.push(chunk);
  }
  child.stdout.on("data", captureOutput);
  child.stderr.on("data", captureOutput);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function expectLine(pattern: RegExp) {
    for (;;) {
      const line = await lines.next();
      assert(!line.done, "review CLI stopped before " + pattern.source);
      if (pattern.test(line.value)) return line.value;
    }
  }
  return { supplied, profile, cwd, child, exit, terminal, lines, expectLine };
}
async function review(run: ReturnType<typeof startReview>) {
  const { supplied, cwd, child, exit, terminal, lines, expectLine } = run;
  const mixed = run.profile === "mixed";
  const open = run.profile === "open";
  if (supplied) {
    writeFileSync(join(cwd, file), roster, { flag: "wx", mode: 0o600 });
    await expectLine(/^Approved roster file$/);
    child.stdin.write(file + "\n");
    await expectLine(/^Approved roster SHA-256$/);
    child.stdin.write(rosterDigest + "\n");
    await expectLine(/^Registrar Ed25519 public key \(64 lowercase hex digits\)$/);
    child.stdin.write(issuer + "\n");
    await expectLine(/^Election reference \(64 lowercase hex digits\)$/);
    child.stdin.write(reference + "\n");
    await expectLine(/^Current roster revision$/);
    child.stdin.write(revision + "\n");
  }
  const opening = await expectLine(/http:\/\/localhost:\d+\/register/);
  const origin = /http:\/\/localhost:\d+/.exec(opening)?.[0];
  assert(origin);
  const locale = supplied ? "es-ES" : "en-GB";
  const words = supplied ? es : en;
  const page = await browser.newPage({
    locale,
    timezoneId: "America/Los_Angeles",
    ...(open && { viewport: { width: 375, height: 812 } }),
  });
  // Chromium exercises its native WebAuthn implementation through CDP.
  // WebKit uses Playwright's virtual authenticator for this browser context.
  if (chosenEngine() === "webkit") await page.context().credentials.install();
  else await virtualPasskey(page);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.goto(origin + "/register");
  const create = page.getByRole("button", { name: words["welcome.createAccount"], exact: true });
  if (chosenEngine() === "webkit") {
    // Exercise the missing API on one fixture even on macOS. Keep the
    // native JSON path for the other fixture wherever the port provides it.
    const missing = await page.evaluate((withoutAPI) => {
      if (withoutAPI)
        Object.defineProperty(globalThis, "PublicKeyCredential", {
          configurable: true,
          value: undefined,
        });
      const pk = globalThis.PublicKeyCredential;
      return (
        !pk?.parseCreationOptionsFromJSON ||
        !pk?.parseRequestOptionsFromJSON ||
        !pk.prototype.toJSON
      );
    }, supplied);
    if (missing) {
      await create.press("Enter");
      await page.getByText(words["error.no-passkeys"], { exact: true }).waitFor();
      assert(!requests.some((path) => path.startsWith("/manage/auth/passkey/")));
      await page.reload();
      await installRegistrationJSON(page);
    }
  }
  await create.press("Enter");
  const heading = page.getByRole("heading", { name: words["code.title"], exact: true });
  const refusal = page.getByRole("alert").filter({ hasText: /\S/ });
  // Fail on the actual refusal instead of timing out on the next screen.
  // Only a known message key is safe to include in the public test log.
  await heading.or(refusal).waitFor();
  if (await refusal.isVisible()) {
    const message = await refusal.textContent();
    const reason = Object.entries(words).find(
      ([key, value]) => key.startsWith("error.") && value === message,
    );
    throw Error("Organizer registration failed (" + (reason?.[0] ?? "unknown") + ")");
  }
  assert.equal(await page.locator("html").getAttribute("lang"), supplied ? "es" : "en");
  const account = await page.locator("code").innerText();
  assert.match(account, /^[A-Za-z0-9_-]{43}$/);
  child.stdin.write(account + "\n");
  await expectLine(/Open or reload/);
  await page.goto(origin);
  for (const path of ["/example.js", "/protocol.js", "/verifier.js", "/manage/elections"]) {
    assert(!requests.includes(path));
    assert.equal((await page.request.get(origin + path)).status(), 404);
  }
  assert(!(await page.evaluate(() => "SafeVoteWeb" in window || "SafeVotePlatform" in window)));
  const title = "Brookside community vote";
  const question = "Should the town open a second library?";
  const titleField = page.getByTestId("field.proposal.title");
  const questionField = page.getByTestId("field.proposal.question");
  const propose = page.getByTestId("review.propose");
  // The wire limit is in UTF-8 bytes. Correcting the first error must
  // leave the other one visible, without staging a partial proposal.
  await titleField.waitFor();
  const profile = page.getByTestId("field.proposal.mixed");
  if (mixed) {
    assert.equal(await profile.isChecked(), false);
    await profile.check();
  } else assert.equal(await profile.count(), 0);
  const openOption = page.getByTestId("field.proposal.openTally");
  if (open) assert.equal(await openOption.isChecked(), false);
  else assert.equal(await openOption.count(), 0);
  await titleField.fill("   ");
  await questionField.fill("é".repeat(129));
  await propose.press("Enter");
  assert(await titleField.evaluate((field) => field === document.activeElement));
  assert.equal(await titleField.getAttribute("aria-invalid"), "true");
  assert.equal(await questionField.getAttribute("aria-invalid"), "true");
  const problem = (n: 1 | 2) =>
    words["form.problems"][n === 1 ? "one" : "other"].replace("{count}", String(n));
  await page.getByText(problem(2), { exact: true }).first().waitFor();
  await titleField.fill(title);
  await page.getByText(problem(1), { exact: true }).first().waitFor();
  assert.notEqual(await titleField.getAttribute("aria-invalid"), "true");
  assert.equal(await questionField.getAttribute("aria-invalid"), "true");
  await propose.press("Enter");
  assert(await questionField.evaluate((field) => field === document.activeElement));
  assert(!requests.includes("/manage/propose"));
  await questionField.fill(question);
  assert.notEqual(await questionField.getAttribute("aria-invalid"), "true");
  if (supplied) {
    for (const [i, voter] of voters.entries()) {
      await page.getByTestId("field.proposal.style/" + i).selectOption(voter.style);
    }
  }
  const screenshots = !supplied && !open && process.env["SV_SCREENSHOTS"];
  async function capture(name: string) {
    if (!screenshots) return;
    assert(!(await page.locator("body").innerText()).includes(account));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(screenshots, name + ".png"),
      fullPage: true,
      animations: "disabled",
    });
  }
  const timing = page.getByTestId("field.proposal.scheduled");
  assert(!(await timing.isChecked()));
  assert.equal(await page.getByTestId("field.proposal.opens").count(), 0);
  await timing.check();
  await propose.press("Enter");
  const times = {
    opens: "2030-01-01T00:00:01Z",
    closes: "2030-01-02T00:00:02Z",
    publicUntil: "2030-02-01T00:00:03Z",
    archiveUntil: "2031-01-01T00:00:04Z",
  };
  const opens = page.getByTestId("field.proposal.opens");
  assert(await opens.evaluate((el) => el === document.activeElement));
  for (const key of Object.keys(times)) {
    assert.equal(
      await page.getByTestId("field.proposal." + key).getAttribute("aria-invalid"),
      "true",
    );
  }
  await timing.uncheck();
  assert.equal(await opens.count(), 0);
  await timing.check();
  for (const [key, time] of Object.entries(times)) {
    await page.getByTestId("field.proposal." + key).fill(time);
  }
  await opens.fill("2030-02-30T00:00:01Z");
  await propose.press("Enter");
  assert.equal(await opens.getAttribute("aria-invalid"), "true");
  assert(!requests.includes("/manage/propose"));
  await opens.fill(times.opens);
  if (open) {
    assert(await openOption.isDisabled());
    await timing.uncheck();
    await openOption.check();
    assert(await timing.isDisabled());
    assert(
      await page.evaluate(
        () => innerWidth === 375 && document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await checkPage(page, open ? "open count election form" : "scheduled election form");
  await capture("organizer");
  await propose.press("Enter");
  await page.getByTestId("review.approve").waitFor();
  async function compareTerminal() {
    if (mixed) await expectLine(/^Ballot credentials .*vote\.example\.test$/);
    if (open) {
      await expectLine(/^Counting method  Shuffle and open ballots for counting$/);
      await expectLine(/^Manual timing$/);
    } else {
      await expectLine(/^Voting and retention times \(UTC\)$/);
      for (const key of ["opens", "closes", "publicUntil", "archiveUntil"] as const) {
        const line = await lines.next();
        assert.equal(line.value, en[`review.${key}`] + "  " + times[key]);
      }
    }
    if (supplied) {
      assert.equal(await expectLine(/^Roster SHA-256 /), "Roster SHA-256 " + rosterDigest);
      for (const [i, voter] of voters.entries()) {
        assert.equal(
          (await lines.next()).value,
          `Registered voter ${i + 1} ${voter.handle} ${voter.style}`,
        );
      }
    }
    await expectLine(/Election code/);
  }
  await compareTerminal();
  await capture("roster");
  child.stdin.write("\n");
  await expectLine(/Still waiting for dashboard approval/);
  const panel = page.getByTestId("review.panel");
  await compareTerminal();
  await panel
    .getByRole("heading", { name: words[open ? "review.manual" : "review.schedule"], exact: true })
    .waitFor();
  const expectedTimes = open ? [] : Object.values(times);
  assert.deepEqual(await panel.locator("time").allTextContents(), expectedTimes);
  assert.equal(await panel.locator("#review-title").innerText(), title);
  assert.equal(await panel.locator(".review-question").innerText(), question);
  if (!open) {
    const schedule = await panel.getByTestId("review.schedule").innerText();
    assert(schedule.includes(supplied ? "enero" : "January"));
    assert(schedule.includes("00:00:01"));
  }
  async function compareVoters() {
    const rows = panel.locator("ol li");
    assert.deepEqual(
      await rows.locator("code").allTextContents(),
      voters.map((v) => v.handle),
    );
    for (const [i, voter] of voters.entries()) {
      assert((await rows.nth(i).innerText()).includes(voter.style));
    }
  }
  if (supplied) await compareVoters();
  async function checkProfile() {
    const summary = panel.getByTestId("review.ballotProfile");
    if (mixed) assert((await summary.innerText()).includes("vote.example.test"));
    else assert.equal(await summary.count(), 0);
    const method = panel.getByTestId("review.openTally");
    if (open) {
      assert(await method.isVisible());
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } else assert.equal(await method.count(), 0);
  }
  await checkProfile();
  const reviewed = await panel.locator("dl code").allTextContents();
  assert.equal(reviewed.length, 3);
  // Commit the actual approval but lose the reply. Only an explicit read
  // of the saved review may resolve the ambiguity. Never post consent twice.
  let approvalStatus = 0;
  await page.route(
    "**/manage/approve",
    async (route) => {
      const submitted = fieldsOf(parse(route.request().postData() ?? ""));
      assert.equal(submitted["ballotProfile"], mixed ? "mixed-test" : undefined);
      assert.equal(submitted["tally"], open ? "open" : undefined);
      if (mixed || open) {
        // Leaving out an approved choice must leave the real proposal pending.
        delete submitted[mixed ? "ballotProfile" : "tally"];
        assert.equal((await route.fetch({ postData: submitted })).status(), 409);
      }
      approvalStatus = (await route.fetch()).status();
      await route.abort();
    },
    { times: 1 },
  );
  const approve = page.getByRole("button", {
    name: words[open ? "review.approveOpen" : "review.approveSchedule"],
  });
  await approve.press("Enter");
  await page.getByRole("heading", { name: words["review.unconfirmed"], exact: true }).waitFor();
  assert.equal(approvalStatus, 200);
  assert.equal(await page.getByTestId("review.approved").count(), 0);
  assert.equal(await page.getByTestId("review.approve").count(), 0);
  const beforeReload = requests.length;
  const tab = chosenEngine() === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  assert(await page.getByTestId("review.reload").evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  await page.getByTestId("review.approved").waitFor();
  await checkProfile();
  if (supplied) await compareVoters();
  const reload = requests.slice(beforeReload);
  const read = reload.indexOf("/manage/review");
  assert(read > 0 && reload.slice(0, read).includes("/manage/reference"));
  assert(reload.slice(read + 1).includes("/manage/reference"));
  assert.deepEqual(await panel.locator("dl code").allTextContents(), reviewed);
  assert.deepEqual(await panel.locator("time").allTextContents(), expectedTimes);
  assert.deepEqual(
    requests.filter((path) => path === "/manage/propose" || path === "/manage/approve"),
    ["/manage/propose", "/manage/approve"],
  );
  const display = await panel.innerText();
  const scope = {
    definition: item(reviewed, 0),
    roll: item(reviewed, 1),
    code: item(reviewed, 2),
  };
  const data = join(cwd, "organizer-data");
  const journal = join(data, "approvals.sqlite");
  // The registrar knows the approved file, current revision and public key.
  // Take the other digests from the dashboard, never from the file to sign.
  async function approveRoster(earliest: number) {
    const line = await expectLine(/^Registrar approval request file /);
    const path = line.slice("Registrar approval request file ".length);
    assert(isAbsolute(path));
    const statement = readFileSync(path);
    const issued = Number(/^issued ([0-9]+)$/m.exec(statement.toString())?.[1]);
    assert(earliest <= issued && issued <= Math.floor(Date.now() / 1000));
    assert.deepEqual(
      statement,
      Buffer.from(
        [
          "safevote-test-roster-approval-v1",
          "issuer " + issuer,
          "reference " + reference,
          "revision " + revision,
          "roster " + rosterDigest,
          "definition " + scope.definition,
          "roll " + scope.roll,
          "election " + scope.code,
          "issued " + issued,
          "expires " + (issued + 900),
          "",
        ].join("\n"),
        "ascii",
      ),
    );
    // Losing and reloading the dashboard reply did not spend the challenge.
    // The registrar's detached approval is still outstanding.
    const db = new DatabaseSync(journal, { readOnly: true });
    try {
      assert(
        db
          .prepare(`SELECT 1 FROM approvals
        WHERE reference=? AND definition=? AND roll=? AND code=? AND approved=1
          AND roster_signed=1 AND roster_issuer=? AND roster_reference=? AND roster_digest=?
          AND roster_revision=? AND enrollment_open=1 AND challenge IS NULL
          AND roster_statement IS NULL AND roster_signature IS NULL`)
          .get(
            account,
            scope.definition,
            scope.roll,
            scope.code,
            issuer,
            reference,
            rosterDigest,
            revision,
          ),
      );
    } finally {
      db.close();
    }
    const signature = sign(null, statement, registrar.privateKey);
    const detached = "detached registrar signature.bin";
    writeFileSync(join(cwd, detached), signature, { flag: "wx", mode: 0o600 });
    await expectLine(/^Detached registrar signature file$/);
    child.stdin.write(detached + "\n");
    return { statement, signature, path };
  }
  const earliest = Math.floor(Date.now() / 1000);
  child.stdin.write("\n");
  const signed = supplied ? await approveRoster(earliest) : undefined;
  const printed = await expectLine(/' verify-(?:open-)?admissions test /);
  assert.equal((await exit)[0], 0);
  const emitted = Buffer.concat(terminal);
  if (supplied) assert(!emitted.includes(file));
  assert(!readdirSync(data).includes("roll.sqlite"));
  const root = join(cwd, "build", "reviews");
  const id = item(readdirSync(root), 0);
  const directory = join(root, id);
  if (signed) assert.equal(realpathSync(signed.path), join(realpathSync(data), `roster-${id}.txt`));
  assert.deepEqual(readdirSync(directory).toSorted(), ["admissions.sva", "pins.json"]);
  const publicPins = readFileSync(join(directory, "pins.json"));
  assert.deepEqual(parse(publicPins.toString()), scope);
  const history = readFileSync(join(directory, "admissions.sva"));
  assert(history.includes(title) && history.includes(question));
  for (const digest of reviewed) assert(display.includes(digest) && emitted.includes(digest));

  // Check the durable claim after the enrolling process has released its
  // connection. This review never starts a poll, so no poll binding can
  // independently block a second enrollment.
  function committedChallenge() {
    const db = new DatabaseSync(journal, { readOnly: true });
    try {
      assert.equal(db.prepare("PRAGMA user_version").get()?.["user_version"], 5);
      const row = db
        .prepare(`SELECT challenge, roster_signed, roster_issuer, roster_reference, roster_digest,
          roster_revision, roster_statement, roster_signature FROM approvals
        WHERE id=? AND reference=? AND definition=? AND roll=? AND code=?
          AND approved=1 AND enrollment_open=0 AND poll_bound=0`)
        .get(id, account, scope.definition, scope.roll, scope.code);
      assert(row);
      assert.equal(row["roster_signed"], signed ? 1 : 0);
      assert.equal(row["roster_issuer"], signed ? issuer : null);
      assert.equal(row["roster_reference"], signed ? reference : null);
      assert.equal(row["roster_digest"], signed ? rosterDigest : null);
      assert.equal(row["roster_revision"], signed ? revision : null);
      assert.deepEqual(row["roster_statement"], signed ? new Uint8Array(signed.statement) : null);
      assert.deepEqual(row["roster_signature"], signed ? new Uint8Array(signed.signature) : null);
      const bytes = row["challenge"];
      assert(bytes instanceof Uint8Array && bytes.length === 32);
      return Buffer.from(bytes);
    } finally {
      db.close();
    }
  }
  const challenge = committedChallenge();
  const reopened = openApprovalStore(journal, false);
  try {
    assert(reopened.approved(id, account, scope));
    const next = challenge.map((byte) => byte ^ 0xff);
    assert.throws(
      () => reopened.claimEnrollment(id, account, scope, next),
      /enrollment-unavailable/,
    );
  } finally {
    reopened.close();
  }
  assert(committedChallenge().equals(challenge));
  for (const bytes of [challenge, Buffer.from(account, "base64url")]) {
    for (const output of [emitted, publicPins, history]) {
      assert(!output.includes(bytes));
      for (const encoding of ["hex", "base64", "base64url"] as const)
        assert(!output.includes(bytes.toString(encoding)));
    }
  }
  const executable = resolve(".lake/build/bin/safevote");
  const command = [
    open ? "verify-open-admissions" : "verify-admissions",
    "test",
    scope.definition,
    scope.code,
  ];
  const packet = join("build", "reviews", id, "admissions.sva");
  assert.equal(
    printed,
    "'" + executable.replaceAll("'", "'\\''") + "' " + command.join(" ") + " < " + packet,
  );
  const output = execFileSync(executable, command, { input: history, encoding: "utf8" });
  const report = fieldsOf(parse(output));
  if (open) {
    assert.equal(report["size"], 7);
    assert(typeof report["root"] === "string" && /^[0-9a-f]{64}$/.test(report["root"]));
    await page.close();
    return;
  }
  assert.equal(report["registrations"], 3);
  assert.deepEqual(report["ballots"], []);
  // Compare the signed definition with the reviewed choice independently of the UI.
  const { leaves, rules } = await freshHistory(
    { definition: scope.definition, election: scope.code },
    history,
  );
  const definition = decode({ depth: 16, size: 1 << 20 }, rules.locked);
  assert(definition.ok && Array.isArray(definition.value));
  const policy: unknown = definition.value[11];
  assert(Array.isArray(policy));
  assert.deepEqual(policy[8], mixed ? ["voter-hybrid", "webauthn-es256"] : ["voter-hybrid"]);
  const rp = "vote.example.test";
  const pin = hash("sha256", cbor(["sv2/ballot-rp", 1n, "webauthn-es256", rp, "https://" + rp]));
  assert.deepEqual(
    definition.value[12],
    mixed ? [["other", "urn:safevote:ballot-rp:v1:sha256:" + pin]] : [],
  );
  if (supplied) {
    const registered = leaves.map(([bytes]) => {
      const leaf = decode({ depth: 8, size: 65536 }, bytes);
      assert(leaf.ok && Array.isArray(leaf.value));
      const handle: unknown = leaf.value[0];
      const style: unknown = leaf.value[2];
      assert(handle instanceof Uint8Array);
      return { handle: Buffer.from(handle).toString("hex"), style };
    });
    assert.deepEqual(registered, voters);
  }
  await page.close();
}

try {
  for (const [supplied, profile] of [
    [false, "ordinary"],
    [true, "ordinary"],
    [true, "mixed"],
    [false, "open"],
  ] as const) {
    const run = startReview(supplied, profile);
    try {
      await review(run);
    } finally {
      if (run.child.exitCode === null) run.child.kill();
      await run.exit;
      rmSync(run.cwd, { recursive: true, force: true });
    }
  }
  console.log(
    "Organizer CLI verified the saved ordinary, mixed and open election histories with their printed commands, including open-count approval at a 375px viewport.",
  );
} finally {
  await browser.close();
}
