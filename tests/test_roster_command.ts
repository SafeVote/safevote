// Reject bad roster inputs before opening a site or starting setup. Exercise
// the real terminal, including when a PostgreSQL poll was requested.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const command = resolve("scripts/dev/organizer-review.ts");
const root = mkdtempSync(join(tmpdir(), "sv-roster-command-"));
const source = join(root, "private voter list.txt");
const approved =
  "safevote-test-roster-v1\n" +
  "ab".repeat(32) +
  " west\n" +
  "cd".repeat(32) +
  " west\n" +
  "ef".repeat(32) +
  " east\n";
const digest = hash("sha256", approved);
const prompts = "Approved roster file\nApproved roster SHA-256\n";
const refused =
  "Could not verify the approved roster. Check the file and its independent SHA-256.\n";
// Even a listener that closes without printing a URL must fail this test.
const noServer =
  "data:text/javascript," +
  encodeURIComponent(
    'import { Server } from "node:net"; Server.prototype.listen = () => process.exit(91);',
  );

function snapshot() {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .toSorted((a, b) => a.localeCompare(b))
    .map((name) => {
      const path = join(root, name);
      const info = lstatSync(path);
      const contents = info.isSymbolicLink()
        ? readlinkSync(path)
        : info.isFile()
          ? hash("sha256", readFileSync(path))
          : null;
      return [name, info.ino, info.mode, contents];
    });
}

function run(
  label: string,
  input: string,
  args: string[] = [],
  stderr = refused,
  stdout = prompts,
  status = 1,
  mode = "--roster",
) {
  const before = snapshot();
  const result = spawnSync(process.execPath, ["--import", noServer, command, mode, ...args], {
    cwd: root,
    env: {},
    encoding: "utf8",
    timeout: 15000,
    killSignal: "SIGKILL",
    input,
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, label);
  // Check every line without printing unexpected private data in test logs.
  assert(result.stdout === stdout && result.stderr === stderr, label + ": unexpected output");
  assert(isDeepStrictEqual(snapshot(), before), label + ": changed files");
}

function answers(path: string, code: string) {
  return path + "\n" + code + "\n";
}

try {
  run("missing file", answers(source, digest));
  run("empty path", answers("", digest), ["--vote", "--ephemeral"]);
  run("EOF before digest", source + "\n", [], "Review cancelled.\n");
  run("cancel before file", "quit\n", [], "Review cancelled.\n", "Approved roster file\n");
  run(
    "duplicate option",
    "",
    ["--roster"],
    "Use --vote for a poll, optionally with --postgres or --external-second. Choose --roster for a list or --signed-roster for registrar approval. Use --ephemeral for a free port. Use --allow-mixed-test to offer test passkeys for ballots. Add --enroll-passkey to enroll one in a mixed poll. Use --allow-open-tally to offer an open count during setup and enrollment, or --run-open-election for the complete walkthrough.\n",
    "",
    2,
  );

  for (const option of ["--vote", "--allow-mixed-test", "--enroll-passkey"]) {
    run(
      "open setup with " + option,
      "",
      ["--allow-open-tally", option],
      "Use --allow-open-tally for setup and enrollment alone. It cannot be combined with --vote, --allow-mixed-test or --enroll-passkey.\n",
      "",
      2,
    );
  }

  for (const option of ["--vote", "--allow-mixed-test", "--enroll-passkey", "--allow-open-tally"]) {
    run(
      "open walkthrough with " + option,
      "",
      ["--run-open-election", option],
      "Use --run-open-election on its own or with --ephemeral for a free port.\n",
      "",
      2,
    );
  }

  // Repeat with other work already in the directory. Supplying a file never
  // authorizes editing an earlier review or regenerating account material.
  const sample = join(root, "examples", "sv2");
  mkdirSync(sample, { recursive: true });
  writeFileSync(join(sample, "approved-roster.txt"), approved);
  run("missing file despite valid sample", answers(source, digest), ["--vote"]);
  const archive = join(root, "build", "reviews", "previous");
  mkdirSync(archive, { recursive: true });
  mkdirSync(join(root, "organizer-data"), { mode: 0o700 });
  writeFileSync(join(archive, "pins.json"), "{}\n");
  writeFileSync(join(root, "organizer-data", "session-secret"), "unchanged", { mode: 0o600 });
  writeFileSync(source, approved, { mode: 0o600 });
  const signedPrompts =
    prompts +
    "Registrar Ed25519 public key (64 lowercase hex digits)\nElection reference (64 lowercase hex digits)\nCurrent roster revision\n";
  for (const [key, election, revision] of [
    [digest.toUpperCase(), digest, "1"],
    [digest, digest.slice(1), "1"],
    ...["0", "01", " 1", "1.5", "9007199254740992"].map((r) => [digest, digest, r]),
  ]) {
    run(
      "invalid registrar inputs",
      answers(source, digest) + [key, election, revision, ""].join("\n"),
      ["--vote", "--postgres"],
      "Could not confirm registrar approval. Check the key, election, current revision and signature, then start a new review.\n",
      signedPrompts,
      1,
      "--signed-roster",
    );
  }
  run("empty digest", answers(source, ""));
  run("malformed digest", answers(source, digest.toUpperCase()));
  run("wrong digest", answers(source, hash("sha256", approved.replace("west", "east"))), [
    "--vote",
    "--external-second",
  ]);
  const alias = join(root, "alias");
  symlinkSync(source, alias);
  run("indirect file", answers(alias, digest));

  // A valid roster gets as far as the selected backend. The empty environment
  // has no configured PostgreSQL writer, so neither service can start.
  const postgres = ["--vote", "--postgres"];
  run(
    "verified before PostgreSQL",
    answers(source, digest),
    postgres,
    "Could not run the PostgreSQL poll. Check the writer login, schema and local build.\n",
  );

  // A matching digest alone must not admit arbitrary private text or cause
  // the organizer to ignore the input and use its generated roster instead.
  const malformed = approved.replace("ab".repeat(32), "person@example.invalid".padEnd(64, "0"));
  writeFileSync(source, malformed);
  run("malformed with matching digest", answers(source, hash("sha256", malformed)), postgres);
  const large = approved + "x".repeat(1024 * 1024);
  writeFileSync(source, large);
  run("oversized with matching digest", answers(source, hash("sha256", large)), ["--vote"]);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "The organizer refused invalid rosters before opening a site or changing existing files.",
);
