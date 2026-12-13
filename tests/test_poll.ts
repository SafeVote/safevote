// Exercise the public poll interfaces and compare signed replies with the
// separate private store. Rehearsal files stay in a disposable cwd.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  symlinkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { backup, DatabaseSync } from "node:sqlite";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { closeStages, sameClose, type CloseState } from "../remote/format2/close-custody.ts";
import { prepareEnrollment } from "../remote/format2/enrollment-proof.ts";
import type { WitnessWinner } from "../remote/format2/reservation-custody.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { pollAccess } from "../remote/organizer/management.ts";
import { copyPollFiles } from "../scripts/package-poll.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { voterCatalogues, voterInvitation } from "../ui/i18n/voter.ts";
import { launchChromium, type Page } from "./browser.ts";
import { checkReceipts } from "./format2-browser-voter.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { acceptPairedAssignment, checkPairedPoll, pairPollDevices } from "./paired-poll.ts";
import { openPlatformAuthenticator } from "./platform-authenticator.ts";
import { voteWithPlatformAssignment } from "./platform-voter-page.ts";
import { pollCompose } from "./poll-compose.ts";
import { checkPollLimits, pollContainer } from "./poll-container.ts";
import { virtualPasskey } from "./virtual-passkey.ts";

const platformMode = process.argv[2] === "--platform";
const externalSecond = process.argv[2] === "--external-second";
const pairedSecond = process.argv[2] === "--paired-second";
const secondMode = pairedSecond
  ? "--paired-second"
  : externalSecond
    ? "--external-second"
    : undefined;
const postgres = process.argv[2] === "--postgres";
const mode = process.argv[3];
const launch =
  mode === "--compose" ? pollCompose : mode === "--container" ? pollContainer : undefined;
assert.deepEqual(
  process.argv.slice(2),
  launch
    ? ["--postgres", mode]
    : postgres
      ? ["--postgres"]
      : secondMode
        ? [secondMode]
        : platformMode
          ? ["--platform"]
          : [],
);
const socket = process.env["SV_POLL_SOCKET"] ?? "";
if (postgres) {
  assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
  assert(lstatSync(socket).isDirectory());
  assert.equal(process.env["SV_POLL_OWNER"], undefined);
}
const cwd = mkdtempSync(join(postgres ? socket : tmpdir(), "sv-poll-"));
// Exercise the same PostgreSQL package as the standalone poll. Only
// the SQLite control run may link to the checkout's build and dependencies.
const image = launch?.(socket, cwd);
const root = image?.root ?? join(cwd, "app");
const runner = image ? "docker" : process.execPath;
if (postgres) {
  if (!image)
    execFileSync(process.execPath, ["scripts/package-poll.ts", root], { stdio: "inherit" });
  for (const path of [
    "remote/format2/store.ts",
    "remote/format2/sqlite-replay.ts",
    "remote/format2/sqlite-snapshot.ts",
    "scripts/dev/sqlite-poll.ts",
    "scripts/dev/replay-poll.ts",
    "remote/control",
    "deploy/postgres/provision-poll.ts",
    "deploy/node_modules/@aws-sdk",
    "deploy/node_modules/@smithy",
    "deploy/package-lock.json",
    "tests",
  ])
    assert(!existsSync(join(root, path)), "unexpected poll file: " + path);
} else {
  copyPollFiles(root);
  mkdirSync(join(root, ".lake/build/bin"), { recursive: true });
  for (const name of [".lake/build/bin/safevote", "remote/organizer/node_modules"])
    symlinkSync(resolve(name), join(root, name));
}
assert.deepEqual(
  readdirSync(join(root, "scripts/dev"))
    .filter((name) => name === "voter-device.ts" || name.startsWith("holder-"))
    .toSorted(),
  ["holder-channel.ts", "holder-frames.ts", "holder-identity.ts", "holder-offer.ts"],
  "only the enrollment authority and shared channel belong in the poll package",
);
assert.deepEqual(
  readdirSync(join(root, "remote/format2")).filter((name) =>
    /^device-(retained-child|envelope|vault|unlock)\.ts$/.test(name),
  ),
  [],
  "the poll package cannot include the voter’s key storage",
);
for (const name of [
  "sqlite-custody.ts",
  "sqlite-close-custody.ts",
  "guarded-replay.ts",
  "primary-snapshot.ts",
  "prefix.ts",
  "prefix-delta.ts",
  "retained-store.ts",
  "schedule.ts",
  "close-custody.ts",
  "close-dispatch.ts",
  "recording-attempt.ts",
  "count-stream.ts",
  "count-signer-client.ts",
  "count-signer-checkpoint.ts",
  "voting-signer.ts",
  "canvass-signer.ts",
  "close-signer.ts",
  "admission-signer.ts",
  "witness-signer.ts",
  "witness-store.ts",
  "recorder-close.ts",
])
  assert(lstatSync(join(root, "remote/format2", name)).isFile());
for (const name of ["scripts/dev/poll-recording.ts", "scripts/replay-poll.ts"])
  assert(lstatSync(join(root, name)).isFile());
assert(
  lstatSync(
    join(
      root,
      postgres ? "deploy/postgres/recovery-snapshot.ts" : "remote/format2/sqlite-snapshot.ts",
    ),
  ).isFile(),
);
const executable = join(root, ".lake/build/bin/safevote");
assert.deepEqual(
  readdirSync(dirname(executable)),
  ["safevote"],
  "the poll must not contain safevote-reference",
);
// The shipped executable must reject removed commands without waiting for EOF.
for (const args of [
  [],
  ["recount", "00".repeat(32)],
  ["recount-with-receipt", "00".repeat(32)],
  ["private-box"],
  ["tabulate"],
  ["log"],
  ["cbor", "lines"],
  ["ballot-header"],
]) {
  const cli = spawn(executable, args, { cwd, timeout: 10000 });
  let reply = "";
  cli.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    reply += chunk;
  });
  await once(cli, "close");
  assert.equal(cli.exitCode, 1);
  assert.equal(reply, "refuse invalid-arguments\n");
}
const browser = await launchChromium(process.env["CHROMIUM"]);
const child = spawn(
  runner,
  [
    ...(image?.host ?? [join(root, "scripts/dev/organizer-review.ts")]),
    "--ephemeral",
    "--vote",
    ...(postgres ? ["--postgres"] : []),
    ...(secondMode ? [secondMode, "--roster"] : []),
    ...(platformMode ? ["--allow-mixed-test", "--enroll-passkey", "--roster"] : []),
  ],
  {
    cwd,
    timeout: 240000,
    killSignal: "SIGKILL",
  },
);
const exit = once(child, "close");
function terminal(proc: typeof child) {
  let emitted = "";
  function capture(chunk: Buffer) {
    emitted += chunk.toString();
  }
  proc.stdout.on("data", capture);
  proc.stderr.on("data", capture);
  const input = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  async function read(pattern: RegExp) {
    for (;;) {
      const line = await input.next();
      assert(!line.done, "CLI stopped before " + pattern.source);
      assert(
        !/^(No signature file issued|Enrollment refused|Assignment refused|Choose check, retry or stop)/.test(
          line.value,
        ),
        "CLI refused while waiting for " + pattern.source,
      );
      if (pattern.test(line.value)) return line.value;
    }
  }
  function write(command: string) {
    proc.stdin.write(command + "\n");
  }
  return {
    lines: input,
    expectLine: read,
    send: write,
    expectPrivate(...values: string[]) {
      for (const value of values)
        assert(!emitted.includes(value), "CLI printed a private identifier");
    },
    async answer(prompt: string, reply: string) {
      await read(new RegExp("^" + prompt));
      write(reply);
    },
    async valueAfter(this: void, label: string) {
      return (await read(new RegExp("^" + label + " "))).slice(label.length).trim();
    },
  };
}
const organizer = terminal(child);
const { lines, expectLine, send, valueAfter } = organizer;

function startHolder() {
  const folder = mkdtempSync(join(cwd, "second device "));
  const device = spawn(
    process.execPath,
    [resolve("scripts/dev/voter-device.ts"), ...(pairedSecond ? ["--paired"] : []), folder],
    {
      cwd: folder,
      timeout: 240000,
      killSignal: "SIGKILL",
    },
  );
  const stopped = once(device, "close");
  const io = terminal(device);
  async function file(label: string, size?: number) {
    const path = await io.valueAfter(label);
    assert(isAbsolute(path));
    assert.equal(realpathSync(dirname(path)), realpathSync(folder));
    const stat = lstatSync(path);
    assert(stat.isFile() && !(stat.mode & 0o077));
    if (size === undefined) assert(stat.size > 0 && stat.size <= 512);
    else assert.equal(stat.size, size);
    return path;
  }
  return {
    ...io,
    folder,
    file,
    async expectExit() {
      assert.equal((await stopped)[0], 0);
    },
    async close() {
      if (device.exitCode === null && device.signalCode === null) device.kill("SIGKILL");
      await stopped;
    },
  };
}
const holder = secondMode ? startHolder() : undefined;

async function issuedAssignment(name: "Primary" | "Replacement" | "Second") {
  const path = await valueAfter(name + " assignment");
  assert(isAbsolute(path));
  const label = name + " assignment code ";
  const line = await lines.next();
  assert(!line.done && line.value.startsWith(label), "Missing " + name + " assignment code");
  const code = line.value.slice(label.length);
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
  assert(code === digest, name + " assignment code mismatch");
  return { path, code };
}

async function revoke(role: "registrar" | "operator", confirm: boolean) {
  const command = "revoke " + role;
  send(command);
  await expectLine(new RegExp("^Type " + command + " to confirm"));
  send(confirm ? command : "cancel");
  await expectLine(confirm ? new RegExp("^Revoked " + role) : /^Role unchanged/);
}

async function assignOperator(account: string, action: "reject" | "cancel" | "confirm") {
  send("assign operator");
  await expectLine(/^Paste the new operator account code\./);
  send(account);
  const reply = await expectLine(/^(Type assign operator to confirm\.|Role unchanged\.)/);
  if (action === "reject") {
    assert(reply.startsWith("Role unchanged."));
    return;
  }
  assert(reply.startsWith("Type assign operator to confirm."));
  send(action === "confirm" ? "assign operator" : "cancel");
  const result = await expectLine(/^(Assigned operator\. Restarting the poll\.|Role unchanged\.)/);
  assert.equal(result.startsWith("Assigned operator."), action === "confirm");
}

// Snapshot the open journal before either withdrawal. Only the immutable
// replacement bytes and local poll ID are missing from the public workflow.
async function snapshotApproval(path: string) {
  const journal = new DatabaseSync(join(cwd, "organizer-data", "approvals.sqlite"), {
    readOnly: true,
  });
  try {
    await backup(journal, path);
    const row = journal.prepare("SELECT id, body, credential FROM poll_bindings").get();
    assert(row);
    const { id, body, credential } = row;
    assert(
      typeof id === "string" && body instanceof Uint8Array && credential instanceof Uint8Array,
    );
    return { id, body, credential };
  } finally {
    journal.close();
  }
}

async function expectNoOperation(page: Page) {
  const reply = await page.evaluate(async () => {
    const response = await fetch("/manage/operation", { cache: "no-store" });
    return { status: response.status, body: await response.text() };
  });
  assert.equal(reply.status, 200);
  const result = fieldsOf(parse(reply.body));
  assert.deepEqual(Object.keys(result), ["operation"]);
  assert(result["operation"] === null);
}

async function register(origin: string) {
  const page = await browser.newPage();
  await virtualPasskey(page);
  await page.goto(origin + "/register");
  await page.getByRole("button", { name: "Create account with a passkey", exact: true }).click();
  await page.getByRole("heading", { name: "Your account code", exact: true }).waitFor();
  const account = await page.locator("code").innerText();
  assert(/^[A-Za-z0-9_-]{43}$/.test(account));
  return { page, account };
}
async function download(page: Page, id: string) {
  const pending = page.waitForEvent("download");
  await page.getByTestId(id).click();
  return pending;
}

function excludesCredentialId(bytes: Buffer, id: Buffer) {
  assert(!bytes.includes(id));
  assert(!bytes.includes(id.toString("base64url")));
  assert(!bytes.includes(id.toString("base64")));
}

let platform: Awaited<ReturnType<typeof openPlatformAuthenticator>> | undefined;
let prefix: PrefixStore | undefined;
let unfrozen: PrefixStore | undefined;
poll: try {
  const rosterCode = "191b3e7ebbc5f21df726bbfd8429f00b01737656fc82c71fb95f2e559af2c900";
  if (secondMode || platformMode) {
    const file = resolve("examples/sv2/approved-roster.txt");
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), rosterCode);
    await organizer.answer("Approved roster file", file);
    await organizer.answer("Approved roster SHA-256", rosterCode);
  }
  const opening = await expectLine(/http:\/\/localhost:\d+\/register/);
  const reportUsage = image && checkPollLimits(image.name);
  const origin = /http:\/\/localhost:\d+/.exec(opening)?.[0] ?? "";
  assert(origin);
  const registrar = await register(origin);
  send(registrar.account);
  await expectLine(/second account/);
  const operator = await register(origin);
  assert(registrar.account !== operator.account);
  send(operator.account);
  let publicKey: Buffer | undefined;
  if (pairedSecond && holder) {
    await pairPollDevices(cwd, organizer, holder);
  } else if (holder) {
    const path = await holder.file("Public key", 2049);
    publicKey = readFileSync(path);
    const digest = await holder.valueAfter("Public key SHA-256");
    assert.equal(digest, createHash("sha256").update(publicKey).digest("hex"));
    await organizer.answer("Second voter public key file", path);
    await organizer.answer("Second voter public key SHA-256", digest);
  }
  await expectLine(/Open or reload/);
  const admin = registrar.page;
  await admin.bringToFront();
  await admin.goto(origin);
  const title = "Brookside community vote";
  const question = "Should the town open a second library?";
  await admin.getByTestId("field.proposal.title").fill(title);
  await admin.getByTestId("field.proposal.question").fill(question);
  if (platformMode) {
    const choice = admin.getByTestId("field.proposal.mixed");
    assert(!(await choice.isChecked()));
    await choice.check();
  }
  await admin.getByTestId("review.propose").click();
  await admin.getByTestId("review.approve").waitFor();
  if (platformMode) {
    await expectLine(/^Ballot credentials .*vote\.example\.test$/);
    await admin.reload();
    await admin.getByTestId("review.approve").waitFor();
    assert.match(
      await admin.getByTestId("review.ballotProfile").innerText(),
      /vote\.example\.test/,
    );
  }
  await expectLine(/^Manual timing$/);
  if (secondMode || platformMode) assert.equal(await valueAfter("Roster SHA-256"), rosterCode);
  const definition = await valueAfter("Election definition");
  const roll = await valueAfter("Voter list");
  const election = await valueAfter("Election code");
  const panel = admin.getByTestId("review.panel");
  await panel.getByRole("heading", { name: en["review.manual"], exact: true }).waitFor();
  assert.equal(await panel.locator("time").count(), 0);
  assert.deepEqual(await panel.locator("dl code").allTextContents(), [definition, roll, election]);
  if (secondMode || platformMode)
    assert.deepEqual(
      await panel.locator("ol code").allTextContents(),
      ["1", "2", "3"].map((digit) => digit.repeat(64)),
    );
  const handle = await panel.locator("ol code").first().textContent();
  assert(handle && /^[0-9a-f]{64}$/.test(handle));
  await admin.getByTestId("review.approve").click();
  await admin.getByTestId("review.approved").waitFor();
  send("");
  let delivered: { path: string; code: string } | undefined;
  if (pairedSecond && holder) {
    delivered = await acceptPairedAssignment(holder, definition, roll, election, "3".repeat(64));
  } else if (holder) {
    const path = await valueAfter("Enrollment request file");
    const digest = await valueAfter("Enrollment approval SHA-256");
    const request = readFileSync(path);
    assert.equal(request.length, 32 + 4 * 2049);
    const keys = Array.from({ length: 4 }, (_, i) =>
      request.subarray(32 + i * 2049, 32 + (i + 1) * 2049),
    );
    assert(publicKey && item(keys, 2).equals(publicKey));
    const messages = await prepareEnrollment(
      { definition, roll, code: election },
      request.subarray(0, 32),
      keys,
    );
    assert.equal(digest, createHash("sha256").update(item(messages, 2)).digest("hex"));
    await holder.answer("Enrollment request file", path);
    await holder.answer("Approved definition", definition);
    await holder.answer("Approved roll", roll);
    await holder.answer("Approved election code", election);
    await holder.answer("Enrollment digest", digest);
    await holder.answer("Type enroll to approve", "enroll");
    const proof = await holder.file("Enrollment proof", 32 + 3405);
    assert.equal(readFileSync(proof).toString("hex", 0, 32), digest);
    await organizer.answer("Second voter enrollment response file", proof);
  }
  if (platformMode) {
    platform = await openPlatformAuthenticator();
    const id = Buffer.from(platform.id);
    for (const account of [registrar, operator])
      account.page.on("request", (request) => {
        excludesCredentialId(Buffer.from(request.url()), id);
        const body = request.postDataBuffer();
        if (body) excludesCredentialId(body, id);
      });
    await organizer.answer(
      "Voting passkey public key",
      Buffer.from(platform.pk).toString("base64url"),
    );
    const challenge = await valueAfter("Voting passkey challenge");
    assert.match(challenge, /^[a-f0-9]{64}$/);
    const assertion = await platform.assert(Buffer.from(challenge, "hex"));
    await organizer.answer("Voting passkey assertion", assertion.toString("base64url"));
  }
  const withdrawalId = await valueAfter("Role checkpoint ID");
  assert.match(withdrawalId, /^[0-9a-f]{64}$/);
  const reservationId = await valueAfter("Reservation journal ID");
  assert.match(reservationId, /^[0-9a-f]{64}$/);
  assert.notEqual(withdrawalId, reservationId);
  const site = await valueAfter("Voter site");
  assert.match(site, /^http:\/\/127\.0\.0\.1:\d+$/);
  // Read the exact handoff before the first assignment. No private line
  // may be mixed into either language block in the packaged terminal.
  for (const locale of ["en", "es"] as const) {
    for (const expected of voterInvitation(locale, site).split("\n")) {
      const line = await lines.next();
      assert(!line.done && line.value === expected, "Unexpected " + locale + " voter invitation");
    }
  }
  const primaryAssignment = await issuedAssignment("Primary");
  const folder = dirname(primaryAssignment.path);
  if (delivered && holder) {
    await checkPairedPoll(organizer, holder, delivered, folder, site);
    send("quit");
    assert.equal((await exit)[0], 0);
    console.log(
      "Paired organizer delivered the verified assignment only to its holder. Local assignment and signing were refused before and after restart.",
    );
    break poll;
  }
  const voter = await browser.newPage();
  voter.setDefaultTimeout(90000);
  // Reach the published listeners with the other site's Host or Origin.
  // Playwright's request context can set headers that page scripts cannot.
  for (const [target, other, path, error] of [
    [origin, site, "/manage/api/finish", "wrong-origin"],
    [site, origin, "/api/head", "unauthorized"],
  ] as const) {
    const wrongHost = await voter.request.get(target, { headers: { host: new URL(other).host } });
    assert.equal(wrongHost.status(), 403);
    assert.deepEqual(parse(await wrongHost.text()), { error: "wrong-host" });
    const crossOrigin = await voter.request.post(target + path, { headers: { origin: other } });
    assert.equal(crossOrigin.status(), 403);
    assert.deepEqual(parse(await crossOrigin.text()), { error });
  }
  const ballotDatabase = join(folder, "test.sqlite");
  const prefixPath = join(folder, "prefix.sqlite");
  const reservationPath = join(folder, "reservation.sqlite");
  const closePath = join(folder, "close.sqlite");
  const signerFiles = [
    "voting-signer.sqlite",
    "voting-checkpoint.sqlite",
    "canvass-signer.sqlite",
    "canvass-checkpoint.sqlite",
    "close-witness-signer.sqlite",
    "close-witness-checkpoint.sqlite",
    "count-witness-signer.sqlite",
    "count-witness-checkpoint.sqlite",
  ].map((file) => join(folder, file));
  const prefixFile = lstatSync(prefixPath);
  assert(prefixFile.isFile() && prefixFile.size > 0);
  if (process.platform !== "win32") assert.equal(prefixFile.mode & 0o077, 0);
  const pins = { definition, election };
  prefix = await openPrefix(prefixPath, pins);
  let retained = await prefix.read();
  assert.equal(retained.size, 7);
  const openingHistory = readFileSync(join(folder, "..", "admissions.sva"));
  assert(retained.history.equals(openingHistory));

  // Observe the journals through independent handles. Every admission spends
  // one reservation and one acknowledgment. Freezing spends another pair.
  const openingSize = retained.size;
  let expectedWinner: WitnessWinner | null = null;
  let completed: { id: string; state: CloseState } | undefined;
  function expectCustody(frozen: boolean) {
    const { size, root: digest, history } = retained;
    const head = { size, root: digest };
    const writer = postgres ? "sv_poll" : "supervisor";
    const authority = openSqliteCustody(reservationPath, pins);
    try {
      assert.equal(authority.id, reservationId);
      assert.deepEqual(authority.snapshot(), {
        pins,
        writer,
        head,
        retired: [],
        pending: null,
        winner: expectedWinner,
        signer: null,
        fenced: false,
        freeze: frozen ? "frozen" : "open",
        serial: 2 * (size - openingSize + Number(frozen)),
      });
      // Every admitted entry used one private signing round. A completed
      // reservation retires its checkpoint before another position starts.
      for (let position = openingSize; position < size; ++position) {
        const file = lstatSync(join(folder, `admission-${position}-signer.sqlite`));
        assert(file.isFile() && file.size > 0 && !(file.mode & 0o077));
      }
      assert(!existsSync(join(folder, `admission-${size}-signer.sqlite`)));
      if (!frozen) {
        assert.equal(authority.closeBinding(), null);
        assert(!existsSync(closePath));
        for (const path of signerFiles) assert(!existsSync(path));
        return;
      }
      for (const path of signerFiles) {
        const file = lstatSync(path);
        assert(file.isFile() && file.size > 0 && !(file.mode & 0o077));
      }
      const ledger = openSqliteCloseCustody(closePath, pins, authority);
      try {
        assert.equal(ledger.reservationId, reservationId);
        const historyDigest = createHash("sha256").update(history).digest("hex");
        assert.deepEqual(authority.closeBinding(), {
          binding: { id: ledger.id, reservationId, pins, head, historyDigest },
          acknowledged: true,
        });
        const state = ledger.snapshot();
        assert.equal(state.writer, writer);
        assert.deepEqual(state.head, head);
        assert.equal(state.serial, 21);
        assert.deepEqual(state.countPrefix, []);
        for (const stage of closeStages) assert(state[stage]?.acknowledged, stage);
        // A new operator account may retrieve, but never replace, a winner.
        completed ??= { id: ledger.id, state };
        assert.equal(ledger.id, completed.id);
        assert(sameClose(state, completed.state));
      } finally {
        ledger.close();
      }
    } finally {
      authority.close();
    }
  }
  expectCustody(false);

  // Read the private copy before another operation can catch it up. For
  // the terminal vote only the holder sees the cast reply, so compare
  // against the public head after checking the retained size and custody.
  async function expectRetained(size: number, history?: string) {
    assert(prefix);
    const prior = retained;
    retained = await prefix.read();
    assert.equal(retained.size, size);
    assert.equal(size, prior.size + 1);
    // Compare the journal with the checkpoint note in the independently
    // retained SVA1 packet. In its SVD1 frame the note is the fourth field.
    const rules = retained.history.subarray(20, 20 + retained.history.readUInt32BE(16));
    assert.equal(rules.subarray(0, 4).toString(), "SVD1");
    let offset = 20;
    for (let i = 0; i < 3; ++i) offset += 4 + rules.readUInt32BE(offset);
    const length = rules.readUInt32BE(offset);
    assert(length > 0 && offset + 4 + length <= rules.length);
    expectedWinner = {
      beforeDigest: createHash("sha256").update(prior.history).digest("hex"),
      note: rules.subarray(offset + 4, offset + 4 + length),
      head: { size, root: retained.root },
      historyDigest: createHash("sha256").update(retained.history).digest("hex"),
    };
    expectCustody(false);
    if (history === undefined) await expectPublicHead();
    else assert(retained.history.toString("base64") === history);
  }

  async function expectReopened(registrarRevoked: boolean) {
    if (registrarRevoked)
      assert.equal(
        await expectLine(/^(Access remains revoked|Poll reopened)/),
        "Access remains revoked for registrar.",
      );
    assert.equal(await valueAfter("Poll reopened"), site);
    expectCustody(!!completed);
    assert(prefix);
    assert.deepEqual(await prefix.read(), retained);
    await expectPublicHead();
  }
  async function expectPublicHead() {
    const response = await voter.request.post(site + "/api/head", {
      headers: { origin: site },
      data: pins,
    });
    assert.equal(response.status(), 200);
    const head = fieldsOf(parse(await response.text()));
    assert.equal(head["size"], retained.size);
    assert.equal(head["root"], retained.root);
    assert(head["history"] === retained.history.toString("base64"));
  }
  async function restart(registrarRevoked = false) {
    send("restart");
    await expectReopened(registrarRevoked);
  }
  function checkReceipt(receipt: Buffer, revision: number, shownTracker?: string | null) {
    const ticket = fieldsOf(parse(receipt.toString()));
    const tracker = ticket["tracker"];
    assert(typeof tracker === "string" && /^[a-f0-9]{64}$/.test(tracker));
    if (shownTracker !== undefined) assert.equal(shownTracker, tracker);
    assert.deepEqual(ticket, { pin: definition, code: election, tracker, revision });
    return { tracker, receipt };
  }
  // The organizer must decline even a real, readable ballot request.
  async function refuseSecondSignature(path: string) {
    send("second " + path);
    assert.equal(
      await expectLine(/^(The second voter signs|SHA-256|That device is not active)/),
      "The second voter signs on their own device.",
    );
  }
  async function vote(role: "primary" | "replacement" | "second") {
    if (role !== "primary") send(role);
    const assignment =
      role === "primary"
        ? primaryAssignment
        : await issuedAssignment(role === "second" ? "Second" : "Replacement");
    if (role === "replacement") {
      const issued = readFileSync(assignment.path);
      await restart(true);
      await expectNoOperation(admin);
      send("primary /unavailable");
      await expectLine(/^That device is not active/);
      send("replacement");
      assert.deepEqual(await issuedAssignment("Replacement"), assignment);
      assert(readFileSync(assignment.path).equals(issued));
    }
    if (role === "second") {
      send("second");
      assert.deepEqual(await issuedAssignment("Second"), assignment);
    }
    assert.equal(dirname(assignment.path), folder);
    assert.equal(existsSync(ballotDatabase), !postgres);
    if (role === "second" && holder) {
      await refuseSecondSignature(join(cwd, "replacement request.bin"));
      assert(assignment.code !== primaryAssignment.code);
      await holder.answer("Private assignment file", assignment.path);
      await holder.answer("Assignment code", assignment.code);
      await holder.answer("Type bind to approve", "bind");
      await holder.answer("Voter site", site);
      assert.equal(await holder.valueAfter("Election"), JSON.stringify(title));
      assert.equal(await holder.valueAfter("Question"), JSON.stringify(question));
      assert.equal(await holder.valueAfter("yes"), JSON.stringify("Yes"));
      assert.equal(await holder.valueAfter("no"), JSON.stringify("No"));
      await holder.answer("Choose yes, no or skip", "no");
      assert.equal(await holder.valueAfter("Your choice"), JSON.stringify("No"));
      await holder.answer("Type cast to approve", "cast");
      const receipt = readFileSync(await holder.file("Receipt"));
      await holder.expectExit();
      await expectRetained(11);
      const recorded = checkReceipt(receipt, 1);
      holder.expectPrivate(
        definition,
        roll,
        election,
        primaryAssignment.code,
        assignment.code,
        recorded.tracker,
      );
      return recorded;
    }
    await voter.bringToFront();
    await voter.goto(site);
    // Follow the labels in each invitation. The signed question stays as issued.
    const messages = role === "replacement" ? voterCatalogues.es : voterCatalogues.en;
    await voter.getByRole("button", { name: messages.languageName, exact: true }).click();
    await voter.getByLabel(messages.code, { exact: true }).fill(assignment.code);
    await voter.getByLabel(messages.assignment, { exact: true }).setInputFiles(assignment.path);
    assert.equal(await voter.getByTestId("question").textContent(), question);
    await voter.getByTestId(role === "primary" ? "yes" : "no").check();
    await voter.getByTestId("review").click();
    await voter.getByTestId("prepare").click();
    await voter.getByTestId("proceed").click();
    const path = join(cwd, role + " request.bin");
    await (await download(voter, "request")).saveAs(path);
    const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (role === "primary" && holder) {
      // This exact file and code just opened the ballot in the browser.
      // The credential is still current and unused, but belongs to someone
      // else. Refuse before asking to use the holder's one-time binding.
      await refuseSecondSignature(path);
      await holder.answer("Private assignment file", assignment.path);
      await holder.answer("Assignment code", assignment.code);
      const reply = await holder.lines.next();
      assert(
        !reply.done && reply.value.startsWith("Assignment refused."),
        "another voter's assignment must be refused before bind approval",
      );
    }
    send(role + " " + path);
    assert.equal(await valueAfter("SHA-256"), digest);
    await expectLine(/type sign to approve/i);
    assert.equal(await voter.getByTestId("request-digest").textContent(), digest);
    send("sign");
    const signature = await valueAfter("Signature file");
    assert(isAbsolute(signature));
    const [response] = await Promise.all([
      voter.waitForResponse(site + "/api/cast"),
      voter.getByTestId("signature").setInputFiles(signature),
    ]);
    assert.equal(response.status(), 200);
    const signed = fieldsOf(parse(await response.text()))["history"];
    assert(typeof signed === "string");
    await expectRetained(role === "primary" ? 8 : role === "replacement" ? 10 : 11, signed);
    const tracker = await voter.getByTestId("tracker").textContent();
    const receipt = readFileSync(await (await download(voter, "receipt")).path());
    return checkReceipt(receipt, role === "replacement" ? 2 : 1, tracker);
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
    if (platformMode && target)
      assert.equal(
        await action.locator(".operation-effect").innerText(),
        en["operation.effect.keep-earlier"],
      );
    await page.getByTestId("operation.review").click();
    if (platformMode && target)
      assert.equal(
        await action.locator(".operation-effect").innerText(),
        en["operation.effect.keep-earlier"],
      );
    await page.getByTestId("operation.confirm").click();
    await page
      .locator('[data-testid="operation.panel"][data-phase="done"]')
      .waitFor({ timeout: 90000 });
    const result = readFileSync(await (await download(page, "operation.download")).path());
    if (!target) {
      expectCustody(true);
      assert(prefix);
      assert.deepEqual(await prefix.state(), { ...retained, frozen: true });
    }
    return result;
  }
  function verify(command: string, bytes: Buffer) {
    const result = runPublicVerifier(
      executable,
      [command, "test", definition, election],
      bytes,
      4096,
    );
    assert.equal(result.status, 0);
    return fieldsOf(parse(result.stdout.toString()));
  }
  if (platform) {
    const { bindVotingPasskey } = await import("../scripts/dev/assignment.ts");
    const initialRecords = verify("verify-admissions", openingHistory);
    assert.equal(initialRecords["registrations"], 3);
    assert.deepEqual(initialRecords["ballots"], []);
    const changed = await operate(admin, retained.size, handle);
    await expectRetained(openingSize + 1, changed.toString("base64"));
    assert.equal(verify("verify-admissions", changed)["replacements"], 1);
    await restart();
    send("replacement");
    const issued = await issuedAssignment("Replacement");
    send("replacement " + join(cwd, "ballot-request.bin"));
    assert.equal(
      await expectLine(/^(The replacement voter signs|That device is not active|SHA-256)/),
      "The replacement voter signs with their passkey.",
    );
    const base = { bytes: readFileSync(issued.path), code: issued.code };
    const stale = { bytes: readFileSync(primaryAssignment.path), code: primaryAssignment.code };
    const id = Buffer.from(platform.id);
    for (const bytes of [openingHistory, changed, base.bytes, stale.bytes])
      excludesCredentialId(bytes, id);
    const ballot = await voteWithPlatformAssignment(
      platform,
      site,
      pins,
      (rawId) => bindVotingPasskey(base.bytes, base.code, Uint8Array.from(rawId)),
      [stale, base],
    );
    // The downloaded receipt, independently retained log and organizer pages
    // all refer to the election approved by these two accounts.
    await expectRetained(openingSize + 2);
    excludesCredentialId(retained.history, id);
    const record = await operate(operator.page, retained.size);
    const counted = verify("verify-disposition", record);
    assert.equal(counted["counted"], 1);
    assert.equal(counted["size"], retained.size + 3);
    const contest = fieldsOf(item(itemsOf(counted["contests"]), 0));
    const group = fieldsOf(item(itemsOf(contest["groups"]), 0));
    assert.deepEqual(group["totals"], [1, 0]);
    assert.deepEqual(counted["ballots"], [
      {
        position: retained.size - 1,
        tracker: ballot.tracker.toString("hex"),
        revision: 1,
        counted: true,
      },
    ]);
    assert.equal(await operator.page.getByTestId("operation.total").innerText(), "1");
    assert.equal(await operator.page.getByTestId("operation.column/1").innerText(), "1");
    assert.equal(await operator.page.getByTestId("operation.column/2").innerText(), "0");
    excludesCredentialId(record, id);
    await checkReceipts(browser, pins, [ballot.receipt], record, ["counted"]);
    organizer.expectPrivate(id.toString("base64url"), id.toString("base64"));
    send("quit");
    assert.equal((await exit)[0], 0);
    console.log(
      "Registrar-approved mixed poll survived restart, counted one passkey-signed Yes, and verified the voter’s downloaded receipt offline.",
    );
    break poll;
  }
  const primary = await vote("primary");
  await restart();
  const replacementHistory = await operate(admin, 8, handle);
  await expectRetained(9, replacementHistory.toString("base64"));
  const history = verify("verify-admissions", replacementHistory);
  assert.equal(history["size"], 9);
  assert.equal(history["replacements"], 1);
  const checkpointPath = join(folder, "access.sqlite");
  const snapshot = join(cwd, "before-revocation.sqlite");
  const saved = postgres ? undefined : await snapshotApproval(snapshot);
  await revoke("registrar", true);
  if (!postgres) {
    const file = lstatSync(checkpointPath);
    assert(file.isFile() && file.size > 0);
    if (process.platform !== "win32") assert.equal(file.mode & 0o077, 0);
  }
  await expectNoOperation(admin);
  const replacement = await vote("replacement");
  const second = await vote("second");
  await revoke("operator", false);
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
  await restart(true);
  send("second /unavailable");
  await expectLine(/^Voting has closed/);
  assert((await operate(operator.page, 11)).equals(tally));
  await revoke("operator", true);
  await expectNoOperation(operator.page);
  const successor = await register(origin);
  assert(successor.account !== registrar.account && successor.account !== operator.account);
  await assignOperator(successor.account, "cancel");
  await expectNoOperation(successor.page);
  const unknownAccount = Buffer.alloc(32, 0x7e).toString("base64url");
  await assignOperator(unknownAccount, "reject");
  await assignOperator(operator.account, "reject");
  await expectNoOperation(operator.page);
  await assignOperator(successor.account, "confirm");
  await expectReopened(true);
  await expectNoOperation(admin);
  await expectNoOperation(operator.page);
  assert((await operate(successor.page, 11)).equals(tally));
  await restart(true);
  await expectNoOperation(admin);
  await expectNoOperation(operator.page);
  assert((await operate(successor.page, 11)).equals(tally));
  reportUsage?.();
  send("quit");
  assert.equal((await exit)[0], 0);
  // Revalidate the entire retained chain from disk with no host or signers.
  prefix.close();
  prefix = undefined;
  prefix = await openPrefix(prefixPath, pins);
  assert.deepEqual(await prefix.read(), retained);
  assert.deepEqual(await prefix.state(), { ...retained, frozen: true });
  expectCustody(true);
  prefix.close();
  prefix = undefined;
  const unfrozenPath = join(folder, "unfrozen-prefix.sqlite");
  unfrozen = await openPrefix(unfrozenPath, pins, openingHistory);
  await unfrozen.retain(retained.history);
  if (!image) {
    const command = join(root, "scripts/poll-archive.ts");
    const archive = join(cwd, "download.svt");
    const summary = join(cwd, "approved.txt");
    writeFileSync(archive, tally, { flag: "wx" });
    const premature = spawnSync(
      process.execPath,
      [command, "summarize", definition, election, unfrozenPath, archive],
      { cwd },
    );
    assert.equal(premature.status, 1);
    assert.equal(premature.stdout.length, 0);
    const savedSummary = execFileSync(
      process.execPath,
      [command, "summarize", definition, election, prefixPath, archive],
      { cwd },
    );
    writeFileSync(summary, savedSummary, { flag: "wx" });
    const args = [command, "recover", definition, election, summary, archive];
    assert(execFileSync(process.execPath, args, { cwd }).equals(tally));
    writeFileSync(summary, Buffer.concat([savedSummary, Buffer.of(0)]));
    const refused = spawnSync(process.execPath, args, { cwd });
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout.length, 0);
  }
  {
    // Reopen through the same CLI an operator uses, without the host, its
    // signing devices or write permission on the stopped SQLite files.
    assert.equal(existsSync(ballotDatabase), !postgres);
    const replay = image?.replay ?? [
      join(root, postgres ? "deploy/postgres/replay-poll.ts" : "scripts/dev/replay-poll.ts"),
    ];
    const copies = [prefixPath, reservationPath, closePath];
    const stopped = postgres ? copies : [...copies, ballotDatabase];
    const before = stopped.map((path) => readFileSync(path));
    for (const path of stopped) {
      if (process.platform !== "win32") chmodSync(path, 0o400);
    }
    const recovered = execFileSync(runner, [...replay, definition, election, prefixPath], {
      cwd,
      maxBuffer: 16 * 1024 * 1024,
    });
    assert(recovered.equals(tally));
    // A valid final history and complete primary are insufficient if either
    // of the original authorities is missing. Replay may never recreate one.
    for (const path of [reservationPath, closePath]) {
      const moved = path + ".offline";
      renameSync(path, moved);
      try {
        const missing = spawnSync(runner, [...replay, definition, election, prefixPath], { cwd });
        assert.equal(missing.status, 1);
        assert.equal(missing.stdout.length, 0);
        assert(!existsSync(path));
      } finally {
        renameSync(moved, path);
      }
    }
    // Require both the exact final history and its independent freeze.
    // Replay must leave an earlier frozen copy and an unfrozen final copy intact.
    const earlierPath = join(folder, "earlier-prefix.sqlite");
    const missingPath = join(folder, "missing-prefix.sqlite");
    const earlier = await openPrefix(earlierPath, pins, openingHistory);
    try {
      await earlier.retain(replacementHistory);
      const short = await earlier.read();
      assert.equal(short.size, 9);
      await earlier.freeze(short);
      for (const args of [
        [definition],
        [definition, election],
        [definition, election, missingPath],
        [definition, "00".repeat(32), prefixPath],
        [election, definition, prefixPath],
        [definition, election, earlierPath],
        [definition, election, unfrozenPath],
      ]) {
        const invalid = spawnSync(runner, [...replay, ...args], { cwd });
        assert.equal(invalid.status, 1);
        assert.equal(invalid.stdout.length, 0);
      }
      assert(!existsSync(missingPath));
      assert.deepEqual(await earlier.state(), { ...short, frozen: true });
    } finally {
      earlier.close();
    }
    for (const [i, path] of stopped.entries()) {
      assert(readFileSync(path).equals(item(before, i)));
      for (const suffix of ["-wal", "-shm", "-journal"]) assert(!existsSync(path + suffix));
    }
    // Keep only the three custody files in the private disposable cluster
    // for the PostgreSQL owner's post-shutdown damage controls.
    if (postgres && mode !== "--compose") {
      const target = join(socket, "browser-custody");
      mkdirSync(target, { mode: 0o700 });
      for (const name of ["prefix.sqlite", "reservation.sqlite", "close.sqlite"])
        copyFileSync(join(folder, name), join(target, name));
    }
  }
  if (postgres) {
    writeFileSync(join(socket, "browser-pins.txt"), definition + "\n" + election + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    writeFileSync(join(socket, "browser-record.svt"), tally, { flag: "wx", mode: 0o600 });
  }
  assert.deepEqual(await unfrozen.state(), { ...retained, frozen: false });
  const accounts = [registrar.account, operator.account, successor.account, unknownAccount];
  organizer.expectPrivate(...accounts);
  holder?.expectPrivate(...accounts);
  for (const url of [site, origin])
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(2000) }), TypeError);
  await checkReceipts(
    browser,
    { definition, election },
    [primary.receipt, replacement.receipt, second.receipt],
    tally,
    ["excluded", "counted", "counted"],
  );
  if (saved) {
    // A new supervisor has no memory of either withdrawal or the handover.
    // Compare the current checkpoint to the pre-withdrawal copy of the journal.
    const binding = {
      ...saved,
      issuer: origin,
      registrar: registrar.account,
      operator: operator.account,
      scope: { definition, roll, code: election },
    };
    const stale = openApprovalStore(snapshot, false);
    assert.throws(() => openAccessCheckpoint(checkpointPath, false), /wrong-access-checkpoint/);
    const checkpoint = openAccessCheckpoint(checkpointPath, false, {
      path: join(folder, "withdrawal.sqlite"),
      id: withdrawalId,
    });
    try {
      const access = pollAccess(checkpoint);
      for (const role of ["registrar", "operator"] as const) {
        assert.equal(stale.active(binding, role), true);
        assert.throws(() => access.active(stale, binding, role), /role-rollback/);
      }
    } finally {
      checkpoint.close();
      stale.close();
    }
  }
  console.log(
    "Poll CLI: three passkey accounts, " +
      (holder ? "two file signatures and one terminal vote" : "three file signatures") +
      ", replacement, guarded reservations and close, revocation, operator handover, verified count, clean shutdown and offline receipts passed.",
  );
} finally {
  if (child.exitCode === null) child.kill("SIGKILL");
  if (child.exitCode !== 0) image?.cleanup();
  await exit;
  await holder?.close();
  await platform?.close();
  unfrozen?.close();
  prefix?.close();
  await browser.close();
  rmSync(cwd, { recursive: true, force: true });
}
