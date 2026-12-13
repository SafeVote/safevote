// Package only the synthetic, local PostgreSQL poll. The build host installs
// locked dependencies. Running the result requires neither npm nor a checkout.
import { execFileSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { coreNotices, readCoreNotices } from "./web-notices.ts";

const source = resolve(import.meta.dirname, "..");
const executable = ".lake/build/bin/safevote";

function copy(destination: string, name: string): void {
  const input = join(source, name);
  const output = join(destination, name);
  if (!lstatSync(input).isFile()) throw Error("Expected a regular file: " + name);
  mkdirSync(dirname(output), { recursive: true });
  copyFileSync(input, output, constants.COPYFILE_EXCL);
}

/** Shared application files for the packaged host and the restricted SQLite test. */
export function pollFiles(backend: "sqlite" | "postgres"): string[] {
  const files = [
    "LICENSE",
    "remote/fields.ts",
    "remote/private-folder.ts",
    "remote/sqlite.ts", // Organizer data, retained history and both custody journals.
    ...[
      "authorities",
      "ballot-profile",
      "checkpoint-ports",
      "checkpoint",
      "close",
      "close-custody",
      "close-dispatch",
      "recorder-close",
      "composite",
      "coordinator",
      "count-stream",
      "count-signer-client",
      "count-signer-checkpoint",
      "voting-signer",
      "canvass-signer",
      "close-signer",
      "admission-signer",
      "admission-files",
      "witness-signer",
      "witness-store",
      "custody-dispatch",
      "recover-ack",
      "recover-clock",
      "reservation-custody",
      "sqlite-custody",
      "sqlite-close-custody",
      "guarded-replay",
      "primary-snapshot",
      "device-child",
      "device-location",
      "device",
      "enrollment-proof",
      "enrollment",
      "finalize",
      "prefix",
      "prefix-delta",
      "stopped-sqlite",
      "poll-archive",
      "proposal",
      "roster",
      "roster-approval",
      "recording",
      "recording-attempt",
      "retained-store",
      "routes",
      "schedule",
      "service",
      "setup",
      "signing",
      "sum",
      "voter-server",
    ].map((name) => "remote/format2/" + name + ".ts"),
    ...[
      "server",
      "identity",
      "format2",
      "assignments",
      "management",
      "operation-port",
      "platform-claim",
      "platform-replacement",
      "poll-access",
      "handover",
      "recent-accounts",
      "succession",
      "review",
      "review-port",
      "lifecycle",
      "approval-store",
      "access-checkpoint",
      "access-withdrawal",
      "proposal",
    ].map((name) => "remote/organizer/" + name + ".ts"),
    "ui/i18n/index.ts",
    "ui/i18n/voter.ts",
    "ui/i18n/locales/en/voter.ts",
    "ui/i18n/locales/es/voter.ts",
    "scripts/web-notices.ts",
    "scripts/poll-archive.ts",
    "scripts/replay-poll.ts",
    "scripts/acknowledge-recording.ts",
    "scripts/stopped-poll.ts",
    "scripts/repair-clock.ts",
    "scripts/read-bounded-file.ts",
    ...[
      "organizer-review",
      "assignment",
      "device-gate",
      "file-signer",
      "enrollment-files",
      "holder-channel",
      "holder-frames",
      "holder-identity",
      "holder-offer",
      "platform-plan",
      "poll",
      "poll-recording",
      "poll-roles",
      "role-terminal",
      "voter-assets",
    ].map((name) => "scripts/dev/" + name + ".ts"),
    ...[
      "index.html",
      "organizer.js",
      "organizer.css",
      "sans.woff2",
      "serif.woff2",
      "source-sans-3-LICENSE.txt",
      "stix-two-text-LICENSE.txt",
      "shadcn-solid-LICENSE.md",
    ].map((name) => "build/organizer-review/" + name),
    ...["index.html", "app.js", "style.css", "shadcn-solid-LICENSE.md", ...coreNotices].map(
      (name) => "build/format2-voter/" + name,
    ),
  ];
  if (backend === "sqlite") {
    for (const name of ["store", "sqlite-snapshot", "sqlite-replay"])
      files.push("remote/format2/" + name + ".ts");
    for (const name of ["sqlite-poll", "replay-poll", "acknowledge-recording", "repair-clock"])
      files.push("scripts/dev/" + name + ".ts");
  } else {
    for (const name of [
      "poll-config",
      "poll-store",
      "format2",
      "recovery-snapshot",
      "replay",
      "replay-poll",
      "acknowledge-recording",
      "repair-clock",
    ])
      files.push("deploy/postgres/" + name + ".ts");
  }
  return files;
}

export function copyPollFiles(
  destination: string,
  backend: "sqlite" | "postgres" = "sqlite",
): void {
  // An old app and its matching integrity tag can agree with each other.
  // Bundle both workers directly from the current sources and reactor inputs.
  const voter = "build/format2-voter";
  const expected = new Set<string>();
  for (const path of pollFiles(backend)) {
    if (path.startsWith(voter + "/")) expected.add(path.slice(voter.length + 1));
    else copy(destination, path);
  }
  const output = resolve(destination, voter);
  execFileSync(process.execPath, ["scripts/build-voter.ts", output], { cwd: source });
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    if (!entry.isFile() || !expected.delete(entry.name)) throw Error("Unexpected voter asset");
  }
  if (expected.size) throw Error("Missing voter asset");
  readCoreNotices(output);
  writeFileSync(
    join(destination, "package.json"),
    JSON.stringify(
      {
        name: "safevote-test-poll",
        private: true,
        type: "module",
        engines: { node: ">=24.12" },
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
}

function install(destination: string, directory: "deploy" | "remote/organizer"): void {
  const cwd = join(destination, directory);
  copy(destination, directory + "/package-lock.json");
  copy(destination, directory + "/package.json");
  execFileSync(
    "npm",
    ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"],
    { cwd, stdio: "inherit" },
  );
  // Keep the installation lock out of the deployed database adapter.
  if (directory === "deploy") rmSync(join(cwd, "package-lock.json"));
  const root = realpathSync(cwd) + sep;
  for (const entry of readdirSync(join(cwd, "node_modules"), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.name === "@aws-sdk" || entry.name === "@smithy")
      throw Error("Unexpected AWS dependencies in local poll");
    if (
      entry.isSymbolicLink() &&
      !realpathSync(join(entry.parentPath, entry.name)).startsWith(root)
    )
      throw Error("External dependency link in local poll");
  }
}

const instructions = `SafeVote local Format 2 poll

For synthetic elections only. All roles run on one host and test guardian
secrets are public. Use only made-up voters and choices.

Use Node 24.12 or later on the platform this package was built for.
Use the matching provision command to prepare a dedicated local PostgreSQL
database and a writer with the guarded poll grants. Keep the owner login
separate. Set SV_POLL_SOCKET to the absolute Unix socket directory (port
5432), SV_POLL_DATABASE to the database and SV_POLL_USER to that writer.

From a private writable working directory, run

  node /absolute/path/to/package/scripts/dev/organizer-review.ts --vote --postgres

To start with three approved test registrations, add --roster. Supply the
file path and its SHA-256 from the person who approved the list through a
separate channel. Compare the three handles and styles with that list.
Use --signed-roster in place of --roster to require the registrar's detached
approval of this exact election and roll. Obtain the Ed25519 public key,
stable election reference and current revision independently. After dashboard
approval, have the registrar check the request before signing its exact bytes.
The terminal accepts the 64-byte signature within 15 minutes.

Follow the terminal prompts. Save the approved definition pin and election
code independently. Type restart at the poll prompt to reopen the voter
site and store while retaining the same devices. Keep the terminal process
running through closing and receipt export.

For each test voter, paste the 64-character assignment code from the
terminal into the voter page before opening that private assignment file.
Keep the code and original file for retries. Do not derive the expected
code from a file you are trying to check.

Keep the original writer, database and journals. This package requires
version 6 of reservation.sqlite. Keep the admission-<position>-signer.sqlite
files with the poll. When PostgreSQL and the journal show the same pending
request, an exact retry can reuse verified signatures and the original time.
If a key operation has no saved reply or the copies disagree, leave voting
stopped and preserve the files for review. Never create a replacement file.

If PostgreSQL committed the entry but the journal still shows it as
pending, keep voting stopped. Stop the supervisor and all other writers.
The command below requires the original pending request, saved note and
matching histories. Do not use a restored backup or switch writers.
Verify the saved definition pin (PIN) and election code (CODE) independently.
Set PREFIX to the original private prefix.sqlite path. Keep all evidence.
Once the operator has confirmed this exact interruption, run

  node /absolute/path/to/package/deploy/postgres/acknowledge-recording.ts "$PIN" "$CODE" "$PREFIX" --confirm

This finishes one pending acknowledgment. It cannot restore a backup,
choose between conflicting copies, reconstruct lost signers or restart
the poll. If it fails, keep voting stopped and inspect all three stores.

If the retained clock alone advanced before an interrupted commit, follow
the stopped clock review in docs/hosting.md from the matching source.
Keep the original Reservation journal ID and an independently confirmed
SHA-256 of the latest signed history. The command requires the original
guarded writer and no pending request or closing work. Use the reported
prior clock values. Keep the poll stopped after repair for verification.

  node /absolute/path/to/package/deploy/postgres/repair-clock.ts "$PIN" "$CODE" "$OPENING" "$PREFIX" "$RESERVATION_ID" "$HISTORY_SHA256" "$PRIMARY_HIGH" "$RETAINED_HIGH" --confirm

To recover the final record after shutdown, use the same database writer.
Set PIN and CODE to the saved definition pin and election code. Set PREFIX
to the path of build/reviews/<id>/private/prefix.sqlite for this poll.
For a live restart preserve voting-signer.sqlite, voting-checkpoint.sqlite,
canvass-signer.sqlite and canvass-checkpoint.sqlite once created. Keep both
signer and checkpoint files for close-witness and count-witness as well.
Keep reservation.sqlite and close.sqlite beside prefix.sqlite in that
private directory. These journals record reservations and acknowledged
closing steps separately from PostgreSQL. Keep all three original files
together. Do not replace a missing journal or mix copies from different
runs. Redirect the result to a new file.

  node /absolute/path/to/package/deploy/postgres/replay-poll.ts "$PIN" "$CODE" "$PREFIX" > recovered.svt

Check the exit status before using the file. Replay requires the completed
poll, its frozen history and matching acknowledgments in both journals.
It cannot finish an interrupted close or restore the signing keys.

Save the signed record and create a separate summary. Keep the summary
under independent custody.

  node /absolute/path/to/package/scripts/poll-archive.ts summarize "$PIN" "$CODE" "$PREFIX" recovered.svt > summary.txt

For scheduled polls, check both signed deadlines. The serve action emits
the full approved record only during the public period. Use fresh paths.

  node /absolute/path/to/package/scripts/poll-archive.ts retention "$PIN" "$CODE" summary.txt recovered.svt
  node /absolute/path/to/package/scripts/poll-archive.ts serve "$PIN" "$CODE" summary.txt recovered.svt > public-copy.svt

After database loss, check that exact archive against the trusted summary.

  node /absolute/path/to/package/scripts/poll-archive.ts recover "$PIN" "$CODE" summary.txt recovered.svt > checked.svt

Use fresh output paths and check both exit codes. A summary alone cannot
restore missing bytes or establish that the archive is the latest one.

The current directory holds local
organizer accounts and private test assignments. Never serve it as a site.
`;

function packagePoll(destination: string): void {
  // Never clean up a pre-existing destination. The parent must already exist.
  mkdirSync(destination, { mode: 0o700 });
  try {
    copyPollFiles(destination, "postgres");
    copy(destination, executable);
    install(destination, "deploy");
    install(destination, "remote/organizer");
    writeFileSync(join(destination, "README.txt"), instructions, { flag: "wx" });
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.main) {
  const destination = process.argv[2];
  if (process.argv.length !== 3 || !destination || !isAbsolute(destination))
    throw Error("Usage: node scripts/package-poll.ts /absolute/path/to/new-directory");
  packagePoll(destination);
  console.log("Packaged the local PostgreSQL poll in " + destination);
}
