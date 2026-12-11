// Retain a real second-voter key, quit before entering any site, and cast
// from a new terminal. The organizer sees only the public enrollment files.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { beginEnrollment } from "../remote/format2/enrollment-proof.ts";
import type { Recording } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { enrollmentScope, provisionTestElection } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { item } from "./helpers.ts";

const script = fileURLToPath(new URL("../scripts/dev/voter-device.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "sv-voter-resume-"));
const folder = join(root, "holder");
const unlock = join(root, "unlock");
const wrong = join(root, "different-unlock");
const assignment = join(root, "original.json");
const refreshed = join(root, "refreshed.json");
const unlockName = "safevote-unlock.bin";
const refusal =
  "Could not resume. Check the original assignment, private folder and unlock folder. If you already signed, use --recover.\n";

type Prompt = (expected: string, answer?: string) => Promise<void>;
async function terminal<T>(
  mode: "--keep" | "--resume",
  run: (prompt: Prompt) => Promise<T>,
  refused = false,
) {
  const child = spawn(process.execPath, [script, mode, folder], {
    cwd: root,
    timeout: 120000,
    killSignal: "SIGKILL",
  });
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (part: string) => {
    errors += part;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  // Allow only the expected lines on both streams. Do not echo unexpected
  // terminal output in an assertion, even on failure.
  let step = 0;
  async function prompt(expected: string, answer?: string) {
    const line = await lines.next();
    step++;
    assert(!line.done && line.value === expected, mode + " unexpected prompt at step " + step);
    if (answer !== undefined) child.stdin.write(answer + "\n");
  }
  try {
    const result = await run(prompt);
    assert.equal(await done, refused ? 1 : 0);
    assert((await lines.next()).done, "unexpected terminal output");
    assert(errors === (refused ? refusal : ""), "unexpected terminal error");
    return result;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await done;
  }
}

const proposal = freshTestProposal();
async function keep(prompt: Prompt) {
  const keyPath = join(folder, "enrollment-key.bin");
  await prompt("Public key " + keyPath);
  const pk = readFileSync(keyPath);
  assert.equal(pk.length, 2049);
  await prompt("Public key SHA-256 " + hash("sha256", pk));
  await prompt(
    "Keep this terminal open until the key is saved. Confirm codes separately. Keep the unlock folder private and separate from your voting files.",
  );

  const authorities = createTestAuthorities();
  const others = Array.from({ length: 4 }, () => createTestSigner("row"));
  const keys = others.map((key, i) => (i === 2 ? pk : key.publicKey));
  const scope = await enrollmentScope(proposal, authorities, keys);
  let challenge: Buffer | undefined;
  const enrollment = await beginEnrollment(scope, keys, (_, bytes) => {
    challenge = bytes;
    return true;
  });
  assert(challenge);
  const digest = hash("sha256", item(enrollment.messages, 2));
  const request = join(root, "request.bin");
  writeFileSync(request, Buffer.concat([challenge, ...keys]), { mode: 0o600 });
  await prompt("Enrollment request file", request);
  await prompt("Approved definition", scope.definition);
  await prompt("Approved roll", scope.roll);
  await prompt("Approved election code", scope.code);
  await prompt("Enrollment digest", digest);
  await prompt("Type enroll to approve", "enroll");
  const proofPath = join(folder, "enrollment-proof.bin");
  await prompt("Enrollment proof " + proofPath);
  const proof = readFileSync(proofPath);
  assert.equal(proof.length, 3437);
  assert(proof.toString("hex", 0, 32) === digest);
  const roll = await enrollment.complete(
    others.map((key, i) =>
      i === 2 ? proof.subarray(32) : key.sign("enrollment", item(enrollment.messages, i)),
    ),
  );
  const election = await provisionTestElection(roll, authorities, proposal);
  const { pins, second, history } = election;
  // Both files are genuine handoffs for this same voter and credential.
  // Only the first one was approved and bound to this restart.
  for (const path of [assignment, refreshed]) {
    const bytes = privateAssignment(pins, second.handle, {
      credential: second.credential,
      history,
    });
    writeFileSync(path, bytes, { mode: 0o600 });
  }
  await prompt("Private assignment file", assignment);
  await prompt("Assignment code", code(assignment));
  await prompt("Type bind to approve", "bind");
  await prompt("Unlock folder", unlock);
  await prompt(
    "Signing key saved. Keep the unlock folder separate. Use --resume before signing or --recover after a submission.",
  );
  await prompt("Voter site", "quit");
  return election;
}

function code(path: string) {
  return hash("sha256", readFileSync(path));
}
async function resume(
  prompt: Prompt,
  path = assignment,
  directory = unlock,
  expected = code(path),
) {
  await prompt("Private assignment file", path);
  await prompt("Assignment code", expected);
  await prompt("Unlock folder", directory);
}
function snapshot() {
  return [folder, unlock, wrong].map((directory) =>
    readdirSync(directory)
      .toSorted()
      .map((name) => {
        const path = join(directory, name);
        const stat = lstatSync(path);
        assert(stat.isFile() && !(stat.mode & 0o077));
        return [name, stat.ino, code(path)];
      }),
  );
}
async function refuse(run: (prompt: Prompt) => Promise<void>) {
  const before = snapshot();
  await terminal("--resume", run, true);
  assert(isDeepStrictEqual(snapshot(), before), "refusal changed retained files");
}
async function emptyRetry() {
  const file = new File([Uint8Array.from(readFileSync(assignment))], "assignment.json");
  const { retry } = await openHolderAssignment(file, code(assignment), folder, false);
  try {
    assert((await retry.read()) === undefined);
  } finally {
    retry.close();
  }
}

try {
  for (const directory of [folder, unlock, wrong]) mkdirSync(directory, { mode: 0o700 });
  const { pins, history, operators } = await terminal("--keep", keep);
  assert.deepEqual(readdirSync(folder).toSorted(), [
    "device.sqlite",
    "enrollment-key.bin",
    "enrollment-proof.bin",
    "retry.sqlite",
  ]);
  assert.deepEqual(readdirSync(unlock), [unlockName]);
  await emptyRetry();
  await refuse((p) => resume(p, refreshed));
  await refuse((p) => resume(p, assignment, unlock, code(refreshed)));
  await refuse((p) => resume(p, assignment, wrong));
  const other = readFileSync(join(unlock, unlockName));
  assert.equal(other.length, 32);
  other.writeUInt8(other.readUInt8() ^ 1);
  writeFileSync(join(wrong, unlockName), other, { mode: 0o600 });
  await refuse((p) => resume(p, assignment, wrong));
  for (const name of ["device.sqlite", "retry.sqlite"]) {
    renameSync(join(folder, name), join(root, name));
    await refuse(() => Promise.resolve());
    renameSync(join(root, name), join(folder, name));
  }

  // Unlocking the device and stopping before review does not spend the grant.
  const before = snapshot();
  await terminal("--resume", async (prompt) => {
    await resume(prompt);
    await prompt("Voter site", "quit");
  });
  assert(isDeepStrictEqual(snapshot(), before), "cancellation changed retained files");

  const store = await openRecordingStore(join(root, "record.sqlite"), pins, history);
  const initial = await store.head();
  const { voter } = electionService(store, async (text) => operators.witness(text));
  const submissions: Recording[] = [];
  const site = await startVoterServer({
    pins,
    voter: {
      head: voter.head,
      async cast(expected, bytes) {
        const recorded = await voter.cast(expected, bytes);
        submissions.push(recorded);
        return recorded;
      },
    },
  });
  try {
    const receipt = join(folder, "receipt.json");
    await terminal("--resume", async (prompt) => {
      await resume(prompt);
      await prompt("Voter site", site.origin);
      await prompt("Election " + JSON.stringify(proposal.title));
      await prompt("Question " + JSON.stringify(proposal.question));
      await prompt('yes  "Yes"');
      await prompt('no  "No"');
      await prompt("skip  Leave this question blank");
      await prompt("Choose yes, no or skip", "no");
      await prompt('Your choice "No"');
      await prompt("Type cast to approve", "cast");
      await prompt("Receipt " + receipt);
    });
    assert.equal(submissions.length, 1);
    const recorded = item(submissions, 0);
    assert.equal(recorded.position, initial.size);
    assert.equal(recorded.revision, 1);
    const tip = await store.head();
    assert.equal(tip.size, initial.size + 1);
    assert(tip.history.equals(recorded.history));
    const ticket = {
      pin: pins.definition,
      code: pins.election,
      tracker: recorded.tracker,
      revision: 1,
    };
    assert(readFileSync(receipt, "utf8") === JSON.stringify(ticket));
    // Acknowledgment cleared the retry packet. The spent grant must still
    // stop this same voter before another site prompt.
    await emptyRetry();
    await refuse(resume);
  } finally {
    await site.close();
    store.close();
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Retained voter key survived cancellation, cast one witnessed ballot and refused reuse.",
);
