// Local synthetic rehearsal. The operator assigns the reviewer here, outside
// the web session. Only the signed-in dashboard can approve that proposal.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import { createInterface } from "node:readline";
import { mixedTestRp } from "../../remote/format2/ballot-profile.ts";
import { createTestAuthorities } from "../../remote/format2/authorities.ts";
import type { ExternalEnrollment, PendingRoll } from "../../remote/format2/enrollment.ts";
import type { EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";
import { createProposalSlot, type ProposalSlot } from "../../remote/format2/proposal.ts";
import { verifyHead, verifyOpenHead } from "../../remote/format2/recording.ts";
import { parseRoster, rosterBytes, type ApprovedRoster } from "../../remote/format2/roster.ts";
import {
  requestRosterApproval,
  rosterPolicy,
  type RosterPolicy,
} from "../../remote/format2/roster-approval.ts";
import { provisionTestElection } from "../../remote/format2/setup.ts";
import { recentAccounts } from "../../remote/organizer/recent-accounts.ts";
import { validReference } from "../../remote/organizer/succession.ts";
import { openApprovalStore } from "../../remote/organizer/approval-store.ts";
import type { ManageFormat2 } from "../../remote/organizer/format2.ts";
import type { ResolveOpenCountJob } from "../../remote/organizer/open-count-port.ts";
import { bindProposal, type ProposalBinding } from "../../remote/organizer/proposal.ts";
import { startOrganizer } from "../../remote/organizer/server.ts";
import { externalEnrollment } from "./enrollment-files.ts";
import { readRequestFile } from "./file-signer.ts";
import { listenHolder, type HolderChannel } from "./holder-channel.ts";
import { readHolderIdentity } from "./holder-identity.ts";
import { deliverAssignment, receiveEnrollment } from "./holder-offer.ts";
import type { PlatformPlan } from "./platform-plan.ts";
import type { PollBackend } from "./poll-recording.ts";

process.umask(0o077);
const args = new Set(process.argv.slice(2));
const voting = args.has("--vote");
const allowOpenTally = args.has("--allow-open-tally");
const runOpen = args.has("--run-open-election");
const enrollPasskey = args.has("--enroll-passkey");
const postgres = args.has("--postgres");
const externalSecond = args.has("--external-second");
const pairedSecond = args.has("--paired-second");
const directory = "organizer-data";
const id = randomBytes(16).toString("hex");
// No readline output or history. A terminal is placed into raw mode so the
// private account reference isn't echoed, including on an unsuccessful paste.
const input = createInterface({
  input: process.stdin,
  terminal: process.stdin.isTTY,
  historySize: 0,
});
const lines = input[Symbol.asyncIterator]();
const stop = new AbortController();
const quit = Error("quit");
function cancel() {
  stop.abort();
  input.close();
}
input.on("SIGINT", cancel);
process.on("SIGINT", cancel);
process.on("SIGTERM", cancel);
process.on("SIGHUP", cancel);

async function prompt(text: string): Promise<string> {
  console.log(text);
  const line = await lines.next();
  if (line.done || line.value === "quit") {
    cancel();
    throw line.done ? Error("cancelled") : quit;
  }
  stop.signal.throwIfAborted();
  return line.value;
}

async function assign() {
  for (;;) {
    const code = await prompt(
      "Paste the account code here and press Enter. Input stays hidden. Type quit to cancel.",
    );
    if (validReference(code)) return code;
    console.log("That isn’t a complete account code. Copy it again from the registration page.");
  }
}

function utc(seconds: number) {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}

// The pending roll owns the original proposal. Read it again on every
// comparison, including when the operator presses Enter before approval.
function compare({ scope, proposal }: PendingRoll, rosterCode?: string) {
  const { schedule } = proposal;
  console.log("Compare these public values with the dashboard before approving.");
  if (proposal.tally === "open")
    console.log("Counting method  Shuffle and open ballots for counting");
  if (proposal.ballotProfile === "mixed-test")
    console.log("Ballot credentials  Hybrid device keys and test passkeys for " + mixedTestRp);
  if (schedule) {
    if (Object.values(schedule).some((seconds) => seconds > 8_640_000_000_000)) {
      console.log("A date is outside the supported UTC range. Cancel this review.");
      return;
    }
    console.log("Voting and retention times (UTC)");
    console.log("Voting opens  " + utc(schedule.opens));
    console.log("Voting closes  " + utc(schedule.closes));
    console.log("Keep public records until  " + utc(schedule.publicUntil));
    console.log("Keep the archive until  " + utc(schedule.archiveUntil));
  } else {
    console.log("Manual timing");
    console.log("No opening, closing or retention dates are set for this election.");
  }
  if (rosterCode) {
    console.log("Compare the file code and these registered rows with the approved roster.");
    console.log("Roster SHA-256 " + rosterCode);
    for (const [index, { handle, style }] of proposal.registrations.entries()) {
      console.log(`Registered voter ${index + 1} ${Buffer.from(handle).toString("hex")} ${style}`);
    }
  }
  console.log("Election definition  " + scope.definition);
  console.log("Voter list           " + scope.roll);
  console.log("Election code        " + scope.code);
  console.log("After approval, press Enter here to enroll the test voters.");
}

function save(
  { definition, roll, code }: EnrollmentScope,
  history: Buffer,
  operation: "verify-admissions" | "verify-open-admissions",
) {
  const root = join("build", "reviews");
  mkdirSync(root, { recursive: true });
  const folder = join(root, id);
  mkdirSync(folder);
  const packet = join(folder, "admissions.sva");
  writeFileSync(packet, history, { flag: "wx" });
  writeFileSync(
    join(folder, "pins.json"),
    JSON.stringify({ definition, roll, code }, null, 2) + "\n",
    { flag: "wx" },
  );
  console.log("Public test history and pins saved in " + folder);
  console.log("Check the witnessed history with");
  const cli = join(import.meta.dirname, "../../.lake/build/bin/safevote");
  const quoted = "'" + cli.replaceAll("'", "'\\''") + "'";
  console.log(`${quoted} ${operation} test ${definition} ${code} < ${packet}`);
}

// Only public enrollment material crosses this boundary. The voter retains
// the device through the poll. A failed exchange ends this proposal.
async function secondVoter() {
  const key = await readRequestFile(await prompt("Second voter public key file"), 2049);
  const expected = await prompt("Second voter public key SHA-256");
  return externalEnrollment(key, expected, async ({ bytes, digest }) => {
    const folder = resolvePath("build", "enrollment", id);
    mkdirSync(folder, { mode: 0o700, recursive: true });
    const file = join(folder, "request.bin");
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    console.log("Enrollment request file " + file);
    console.log("Enrollment approval SHA-256 " + digest);
    return readRequestFile(await prompt("Second voter enrollment response file"), 3437);
  });
}

async function confirmRoster(policy: RosterPolicy, scope: EnrollmentScope) {
  const request = await requestRosterApproval(policy, scope);
  stop.signal.throwIfAborted();
  const path = resolvePath(directory, "roster-" + id + ".txt");
  writeFileSync(path, request.statement, { flag: "wx", mode: 0o600 });
  console.log("Registrar approval request file " + path);
  const response = await prompt("Detached registrar signature file");
  try {
    const signature = await readRequestFile(response, 64);
    return await request.verify(signature);
  } catch {
    throw Error("roster-approval");
  }
}

async function run(backend: PollBackend, roster?: ApprovedRoster, policy?: RosterPolicy) {
  if (policy && policy.roster !== roster?.code) throw Error("roster-approval");
  let binding: ProposalBinding | undefined;
  let management: ManageFormat2 | undefined;
  let assignedOpenCount: ResolveOpenCountJob | undefined;
  const accounts = recentAccounts(() => Math.floor(Date.now() / 1000));
  const admin = await startOrganizer(directory, {
    port: args.has("--ephemeral") ? 0 : 9090,
    ...(voting && {
      onReference: (reference, time) => accounts.observe(reference, time),
      format2: async (actor, action, ref) => management?.(actor, action, ref),
    }),
    ...(runOpen && {
      openCountJob: (issuer, reference) =>
        stop.signal.aborted ? undefined : assignedOpenCount?.(issuer, reference),
    }),
    review: (issuer, ref) => binding?.review(issuer, ref),
    propose(issuer, ref) {
      const port = binding?.propose(issuer, ref);
      if (!port) return undefined;
      return {
        ...(port.allowMixedTest && { allowMixedTest: port.allowMixedTest }),
        ...(port.allowOpenTally && { allowOpenTally: port.allowOpenTally }),
        async propose(proposal) {
          if (enrollPasskey && proposal.ballotProfile !== "mixed-test") return false;
          if (runOpen && proposal.tally !== "open") return false;
          const staged = await port.propose(proposal);
          const pending = staged && binding && slot?.pending();
          if (pending) compare(pending, roster?.code);
          return staged;
        },
      };
    },
  });
  let slot: ProposalSlot | undefined;
  let enrollment: Awaited<ReturnType<typeof listenHolder>> | undefined;
  try {
    stop.signal.throwIfAborted();
    console.log("Synthetic election only. Use a test passkey and no real voter data.");
    console.log("Open " + admin.origin + "/register and sign in to get the account code.");
    const reference = await assign();
    let closingRef: string | undefined;
    if (voting) {
      console.log(
        "For the second account, open " +
          admin.origin +
          "/register in a separate browser profile. This account will close and count the election.",
      );
      closingRef = await assign();
      while (closingRef === reference) {
        console.log("Closing requires a different account. Paste the second account’s code.");
        closingRef = await assign();
      }
    }
    const authorities = runOpen
      ? createTestAuthorities({ allowOpenTally: true })
      : createTestAuthorities();
    let channel: HolderChannel | undefined;
    let participant: ExternalEnrollment | undefined;
    if (pairedSecond) {
      const identity = await readHolderIdentity(await prompt("Enrollment identity folder"));
      try {
        enrollment = await listenHolder(identity, stop.signal);
      } finally {
        identity.key.fill(0);
      }
      console.log("Enrollment port " + enrollment.port);
      channel = await enrollment.accept();
      participant = await receiveEnrollment(channel);
    } else if (externalSecond) {
      participant = await secondVoter();
    }
    slot = createProposalSlot(admin.origin, reference, authorities, participant, roster, {
      ...(args.has("--allow-mixed-test") && { allowMixedTest: true }),
      ...((allowOpenTally || runOpen) && { allowOpenTally: true }),
    });
    const journal = join(directory, "approvals.sqlite");
    const store = openApprovalStore(journal, true, policy);
    try {
      binding = bindProposal(slot, store, id, admin.origin, reference);
      console.log(
        "Open or reload " + admin.origin + "/ in the same browser and create a test proposal.",
      );
      if (allowOpenTally || runOpen)
        console.log("For an open count, select “Shuffle and open ballots for counting”.");
      if (enrollPasskey)
        console.log(
          "Select “Allow a voting passkey in this test election” before submitting the proposal.",
        );
      for (;;) {
        await prompt(
          "Follow the dashboard instructions, compare the public values here and press Enter after approval.",
        );
        const pending = slot.pending();
        if (!pending) {
          console.log("No proposal is ready yet.");
          continue;
        }
        let approved: EnrollmentScope;
        try {
          approved = binding.approvedScope();
        } catch (error) {
          if (!(error instanceof Error && error.message === "approval-required")) throw error;
          console.log("Still waiting for dashboard approval.");
          compare(pending, roster?.code);
          continue;
        }
        binding = undefined;
        const rosterGrant = policy ? await confirmRoster(policy, approved) : undefined;
        stop.signal.throwIfAborted();
        console.log("Enrolling synthetic voters and checking the witnessed history…");
        const roll = await pending.enroll(approved, (scope, challenge) =>
          store.claimEnrollment(id, reference, scope, challenge, rosterGrant),
        );
        try {
          stop.signal.throwIfAborted();
          const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
          stop.signal.throwIfAborted();
          await roll.bind(election.pins.election);
          const open = pending.proposal.tally === "open";
          const verify = open ? verifyOpenHead : verifyHead;
          await verify(election.pins, election.history);
          stop.signal.throwIfAborted();
          if (channel) {
            await deliverAssignment(channel, election);
            enrollment?.close();
            stop.signal.throwIfAborted();
          }
          save(approved, election.history, open ? "verify-open-admissions" : "verify-admissions");
          if (runOpen) {
            const { runOpenElection } = await import("./open-election.ts");
            stop.signal.throwIfAborted();
            try {
              await runOpenElection({
                election,
                roll,
                authorities,
                question: pending.proposal.question,
                id,
                prompt,
                signal: stop.signal,
                install(job) {
                  assignedOpenCount =
                    job &&
                    ((issuer, ref) =>
                      issuer === admin.origin && ref === reference ? job : undefined);
                },
              });
            } catch (error) {
              if (error !== quit) throw error;
            } finally {
              assignedOpenCount = undefined;
            }
          } else if (closingRef) {
            const { runPoll } = await import("./poll.ts");
            stop.signal.throwIfAborted();
            const { title, question } = pending.proposal;
            let platform: PlatformPlan | undefined;
            if (enrollPasskey) {
              const { preparePlatformPlan } = await import("./platform-plan.ts");
              platform = await preparePlatformPlan(election, authorities, prompt);
            }
            stop.signal.throwIfAborted();
            try {
              await runPoll({
                openDirectory: () => openApprovalStore(journal, false),
                approved,
                backend,
                issuer: admin.origin,
                registrar: reference,
                operator: closingRef,
                title,
                question,
                election,
                roll,
                ...(platform && { platform }),
                secondVoter: pairedSecond ? "paired" : externalSecond ? "external" : "local",
                id,
                recent: (account) => accounts.recent(account),
                prompt,
                install(grant: ManageFormat2 | undefined) {
                  management = grant;
                },
              });
            } catch (error) {
              // An explicit quit after export ends an open rehearsal normally.
              if (error !== quit) throw error;
            }
          }
          return;
        } finally {
          management = undefined;
          await roll.close();
        }
      }
    } finally {
      binding = undefined;
      store.close();
    }
  } finally {
    enrollment?.close();
    const closed = new Promise<void>((resolve) => admin.server.close(() => resolve()));
    admin.server.closeAllConnections();
    await Promise.all([closed, slot?.close()]);
  }
}

// Select storage once, before opening either site. A failed PostgreSQL
// connection must never silently create a different election in SQLite.
async function start() {
  if (runOpen && (voting || args.has("--allow-mixed-test") || enrollPasskey || allowOpenTally)) {
    console.error("Use --run-open-election on its own or with --ephemeral for a free port.");
    process.exitCode = 2;
    return;
  }
  if (allowOpenTally && (voting || args.has("--allow-mixed-test") || enrollPasskey)) {
    console.error(
      "Use --allow-open-tally for setup and enrollment alone. It cannot be combined with --vote, --allow-mixed-test or --enroll-passkey.",
    );
    process.exitCode = 2;
    return;
  }
  if (enrollPasskey && (!voting || !args.has("--allow-mixed-test"))) {
    console.error("Use --enroll-passkey with both --vote and --allow-mixed-test.");
    process.exitCode = 2;
    return;
  }
  if (pairedSecond && (!voting || externalSecond)) {
    console.error(
      "Use --paired-second with --vote. Choose one enrollment method for the second voter.",
    );
    process.exitCode = 2;
    return;
  }
  if (
    ((postgres || externalSecond) && !voting) ||
    (args.has("--roster") && args.has("--signed-roster")) ||
    args.size !== process.argv.length - 2 ||
    [...args].some(
      (arg) =>
        ![
          "--ephemeral",
          "--vote",
          "--allow-mixed-test",
          "--allow-open-tally",
          "--run-open-election",
          "--enroll-passkey",
          "--postgres",
          "--external-second",
          "--paired-second",
          "--roster",
          "--signed-roster",
        ].includes(arg),
    )
  ) {
    console.error(
      "Use --vote for a poll, optionally with --postgres or --external-second. Choose --roster for a list or --signed-roster for registrar approval. Use --ephemeral for a free port. Use --allow-mixed-test to offer test passkeys for ballots. Add --enroll-passkey to enroll one in a mixed poll. Use --allow-open-tally to offer an open count during setup and enrollment, or --run-open-election for the complete walkthrough.",
    );
    process.exitCode = 2;
    return;
  }
  let roster: ApprovedRoster | undefined;
  let policy: RosterPolicy | undefined;
  if (args.has("--roster") || args.has("--signed-roster")) {
    const path = await prompt("Approved roster file");
    const code = await prompt("Approved roster SHA-256");
    try {
      roster = parseRoster(await readRequestFile(path, rosterBytes), code);
    } catch {
      console.error(
        "Could not verify the approved roster. Check the file and its independent SHA-256.",
      );
      process.exitCode = 1;
      return;
    }
    if (args.has("--signed-roster")) {
      const issuer = await prompt("Registrar Ed25519 public key (64 lowercase hex digits)");
      const reference = await prompt("Election reference (64 lowercase hex digits)");
      const revision = await prompt("Current roster revision");
      try {
        if (!/^[1-9][0-9]{0,15}$/.test(revision)) throw Error();
        policy = rosterPolicy({
          issuer,
          reference,
          roster: roster.code,
          revision: Number(revision),
        });
      } catch {
        throw Error("roster-approval");
      }
    }
    stop.signal.throwIfAborted();
  }
  if (!postgres) {
    const { sqlitePollBackend } = await import("./sqlite-poll.ts");
    await run(
      sqlitePollBackend(join("build", "reviews", id, "private", "test.sqlite")),
      roster,
      policy,
    );
    return;
  }
  const { connectPollStore } = await import("../../deploy/postgres/poll-store.ts");
  const writer = await connectPollStore();
  try {
    stop.signal.throwIfAborted();
    console.log("Recording synthetic ballots in PostgreSQL. Organizer accounts stay on this host.");
    await run(writer, roster, policy);
  } finally {
    await writer.close();
  }
}

try {
  await start();
} catch (error) {
  if (stop.signal.aborted) console.error("Review cancelled.");
  else if (
    args.has("--signed-roster") &&
    error instanceof Error &&
    [
      "roster-approval",
      "enrollment-unavailable",
      "roster.unavailable",
      "approval-mismatch",
    ].includes(error.message)
  )
    console.error(
      "Could not confirm registrar approval. Check the key, election, current revision and signature, then start a new review.",
    );
  else if (error instanceof Error && "code" in error && error.code === "EADDRINUSE")
    console.error("Port 9090 is already in use. Stop the other organizer first.");
  else
    console.error(
      postgres
        ? "Could not run the PostgreSQL poll. Check the writer login, schema and local build."
        : "Could not finish the synthetic election. Check the local build and restart the review.",
    );
  process.exitCode = 1;
} finally {
  input.close();
}
