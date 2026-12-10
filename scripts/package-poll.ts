// Package only the synthetic, local PostgreSQL poll. The build host installs
// locked dependencies. Running the result requires neither npm nor a checkout.
import { execFileSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { isFields } from "../remote/fields.ts";
import { coreNotices } from "./web-notices.ts";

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
export function copyPollFiles(destination: string): void {
  for (const path of [
    "LICENSE",
    "remote/fields.ts",
    "remote/sqlite.ts", // Organizer accounts and approvals only.
    ...[
      "authorities",
      "checkpoint-ports",
      "checkpoint",
      "close",
      "composite",
      "coordinator",
      "device-child",
      "device",
      "enrollment-proof",
      "enrollment",
      "finalize",
      "proposal",
      "recording",
      "routes",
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
      "poll-access",
      "handover",
      "recent-accounts",
      "succession",
      "review",
      "review-port",
      "lifecycle",
      "approval-store",
      "access-checkpoint",
      "proposal",
    ].map((name) => "remote/organizer/" + name + ".ts"),
    "scripts/web-notices.ts",
    ...[
      "organizer-review",
      "assignment",
      "file-signer",
      "poll",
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
  ])
    copy(destination, path);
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
  if (directory === "deploy") {
    // Keep the exact pg pin and transitive resolutions from deploy. npm ci
    // only installs the dependencies requested by this smaller manifest.
    const manifest: unknown = JSON.parse(readFileSync(join(source, "deploy/package.json"), "utf8"));
    if (
      !isFields(manifest) ||
      !isFields(manifest["dependencies"]) ||
      typeof manifest["dependencies"]["pg"] !== "string"
    )
      throw Error("Missing PostgreSQL dependency");
    writeFileSync(
      join(cwd, "package.json"),
      JSON.stringify(
        {
          ...manifest,
          dependencies: { pg: manifest["dependencies"]["pg"] },
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } else copy(destination, directory + "/package.json");
  execFileSync(
    "npm",
    ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"],
    { cwd, stdio: "inherit" },
  );
  // The build lock also describes cloud packages omitted from the runtime.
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
Provision a dedicated local PostgreSQL database separately. Set
SV_POLL_SOCKET to its absolute Unix socket directory (port 5432),
SV_POLL_DATABASE to the database and SV_POLL_USER to its ordinary writer.
Keep the owner login separate.

From a private writable working directory, run

  node /absolute/path/to/package/scripts/dev/organizer-review.ts --vote --postgres

Follow the terminal prompts. Save the approved definition pin and election
code independently. Type restart at the poll prompt to reopen the voter
site and store while retaining the same devices. Keep the terminal process
running through closing and receipt
export. To recover the final record after shutdown with the same writer,
use the saved pins and redirect to a new file.

  node /absolute/path/to/package/deploy/postgres/replay-poll.ts "$PIN" "$CODE" > recovered.svt

Check the exit status before using the file. Only a completed poll with a
verified journal can be replayed. The current directory holds local
organizer accounts and private test assignments. Never serve it as a site.
`;

function packagePoll(destination: string): void {
  // Never clean up a pre-existing destination. The parent must already exist.
  mkdirSync(destination, { mode: 0o700 });
  try {
    copyPollFiles(destination);
    copy(destination, executable);
    for (const name of ["poll-config", "poll-store", "format2", "replay", "replay-poll"])
      copy(destination, "deploy/postgres/" + name + ".ts");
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
