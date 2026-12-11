// Exercise the actual second-voter terminal with its own ephemeral key. Only
// the verified enrollment and assignment may reach the voter-site prompt.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { hash, randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { beginEnrollment } from "../remote/format2/enrollment-proof.ts";
import { checkReissue, proposeReissue } from "../remote/format2/recording.ts";
import { enrollmentScope, provisionTestElection } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderTerminal, type HolderBallot } from "../scripts/dev/holder-terminal.ts";
import { item } from "./helpers.ts";

const script = fileURLToPath(new URL("../scripts/dev/voter-device.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "sv-holder-"));
const folder = join(root, "out");
const keyPath = join(folder, "enrollment-key.bin");
const proofPath = join(folder, "enrollment-proof.bin");
const pin = () => randomBytes(32).toString("hex");
function refuse(path: string, ...args: string[]) {
  const test = spawnSync(process.execPath, [script, ...args, path], {
    input: "quit\n",
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(test.status, 1);
  assert.equal(test.stdout, "");
  assert(!test.stderr.includes(path));
}

async function exercise(mode: "cancel" | "invalid" | "recover") {
  const args = mode === "recover" ? [script, "--recover", folder] : [script, folder];
  const child = spawn(process.execPath, args, {
    cwd: root,
    timeout: 60000,
    killSignal: "SIGKILL",
  });
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (part: string) => {
    errors += part;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function read() {
    const line = await lines.next();
    assert(!line.done);
    return line.value;
  }
  async function prompt(expected: string, answer?: string) {
    assert.equal(await read(), expected);
    if (answer !== undefined) child.stdin.write(answer + "\n");
  }
  try {
    const path = join(root, "private-request");
    if (mode === "recover") {
      // This run stops at the site prompt, before opening the retry store.
      // It must not generate a new key or offer to bind an assignment.
      await prompt("Private assignment file", path);
      await prompt("Assignment code", hash("sha256", readFileSync(path)));
      await prompt("Voter site", "quit");
      assert.equal(await done, 0);
      assert((await lines.next()).done);
      assert.equal(errors, "");
      return;
    }
    const cancel = mode === "cancel";
    await prompt("Public key " + keyPath);
    const pk = readFileSync(keyPath);
    assert.equal(pk.length, 2049);
    await prompt("Public key SHA-256 " + hash("sha256", pk));
    assert.match(await read(), /^Use independently confirmed codes/);

    const authorities = createTestAuthorities();
    const proposal = freshTestProposal();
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
    const requestBytes = Buffer.concat([challenge, ...keys]);
    writeFileSync(path, requestBytes);
    async function enroll(expected: string, approval: string) {
      await prompt("Enrollment request file", path);
      await prompt("Approved definition", scope.definition);
      await prompt("Approved roll", scope.roll);
      await prompt("Approved election code", scope.code);
      await prompt("Enrollment digest", expected);
      await prompt("Type enroll to approve", approval);
    }
    await enroll(digest, "no");
    await enroll(hash("sha256", requestBytes), "enroll");
    assert.match(await read(), /^Enrollment refused\./);
    assert.deepEqual(readdirSync(folder), ["enrollment-key.bin"]);
    await enroll(digest, "enroll");
    await prompt("Enrollment proof " + proofPath);
    const proof = readFileSync(proofPath);
    assert.equal(proof.length, 3437);
    assert.equal(proof.toString("hex", 0, 32), digest);
    const roll = await enrollment.complete(
      others.map((key, i) =>
        i === 2 ? proof.subarray(32) : key.sign("enrollment", item(enrollment.messages, i)),
      ),
    );

    const { pins, history, primary, second, replacement, reissue, operators } =
      await provisionTestElection(roll, authorities, proposal);
    const { handle } = second;
    const current = { credential: second.credential, history };
    const valid = privateAssignment(pins, handle, current);
    async function assign(bytes: Buffer, code = hash("sha256", bytes)) {
      writeFileSync(path, bytes);
      await prompt("Private assignment file", path);
      await prompt("Assignment code", code);
    }
    await assign(valid, pin());
    assert.match(await read(), /^Assignment refused\./);
    for (const field of ["definition", "election"]) {
      await assign(privateAssignment({ ...pins, [field]: pin() }, handle, current));
      assert.match(await read(), /^Assignment refused\./);
    }
    // All these files have the approved pins and their own correct code.
    // Even a valid registration for another voter cannot consume this key's
    // one binding. The real second-voter file must still work afterwards.
    const first = { credential: primary.credential, history };
    const change = await proposeReissue(pins, history, reissue, replacement.credential);
    const note = Buffer.from(await operators.witness(change.checkpoint));
    const updated = await checkReissue(pins, history, reissue, replacement.credential, note);
    const rejected = {
      dummy: privateAssignment(pins, handle, { credential: Buffer.of(2), history: Buffer.of(1) }),
      otherDevice: privateAssignment(pins, primary.handle, first),
      wrongHandle: privateAssignment(pins, primary.handle, current),
      replacement: privateAssignment(
        pins,
        primary.handle,
        { credential: replacement.credential, history: updated.history },
        first,
      ),
    };
    for (const [kind, other] of Object.entries(rejected)) {
      await assign(other);
      assert.match(await read(), /^Assignment refused\./, kind);
    }
    await assign(valid);
    await prompt("Type bind to approve", "no");
    await assign(valid);
    await prompt("Type bind to approve", "bind");

    const origin = "http://127.0.0.1:9090/private-site";
    await prompt("Voter site", cancel ? "quit" : origin);
    assert.equal(await done, cancel ? 0 : 1);
    assert((await lines.next()).done);
    if (cancel) assert.equal(errors, "");
    else {
      assert.match(errors, /Keep the folder for --recover/);
      for (const secret of [
        origin,
        path,
        digest,
        scope.code,
        handle.toString("hex"),
        hash("sha256", valid),
      ])
        assert(!errors.includes(secret));
    }
    assert.deepEqual(readdirSync(folder).toSorted(), [
      "enrollment-key.bin",
      "enrollment-proof.bin",
    ]);
    for (const name of [keyPath, proofPath]) assert.equal(lstatSync(name).mode & 0o777, 0o600);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await done;
  }
}

async function dialog() {
  const ballot: HolderBallot = {
    rules: { known: true, lines: [{ key: "mode", args: [] }] },
    title: 'Library "A" – café',
    question: "Open on Sundays?",
    options: [
      { id: "no", label: "Non" },
      { id: "yes", label: "Oui" },
    ],
  };
  const output: string[] = [];
  const commands: string[] = [];
  const view = holderTerminal(
    async (question) => {
      output.push(question);
      const answer = commands.shift();
      assert(answer);
      return answer;
    },
    (line) => output.push(line),
  );

  // Refuse before displaying even the first label or accepting a choice.
  for (const hazard of [
    "\x1b[2J",
    "\u009b",
    "\r",
    "\n",
    "\u007f",
    "\u2028",
    "\u2029",
    "\u202e",
    "\u2067",
    "\u200b",
    "\udc00",
  ]) {
    const text = "spoof" + hazard;
    for (const bad of [
      { ...ballot, title: text },
      { ...ballot, question: text },
      { ...ballot, options: [item(ballot.options, 0), { id: "yes" as const, label: text }] },
    ]) {
      await assert.rejects(view.choose(bad), /unsafe-display/);
      await assert.rejects(view.approve(bad, "no"), /unsafe-display/);
    }
    assert.throws(() => view.receipt(text), /unsafe-display/);
  }
  assert.equal(output.length, 0);
  commands.push("YES", "no", " cast", "cast", "skip", "cast");
  assert.equal(await view.choose(ballot), "no");
  assert(output.includes("This is a practice election."));
  assert.equal(output[0], "Election " + JSON.stringify(ballot.title));
  assert.deepEqual(
    output.slice(
      output.indexOf("Question " + JSON.stringify(ballot.question)),
      output.indexOf('yes  "Oui"') + 1,
    ),
    ["Question " + JSON.stringify(ballot.question), 'no  "Non"', 'yes  "Oui"'],
  );
  assert.equal(await view.approve(ballot, "no"), false);
  assert.equal(output.at(-2), 'Your choice "Non"');
  assert.equal(await view.approve(ballot, "yes"), true);
  assert.equal(output.at(-2), 'Your choice "Oui"');
  assert.equal(await view.choose(ballot), "skip");
  assert.equal(await view.approve(ballot, "skip"), true);
  assert.equal(output.at(-2), "Your choice (blank)");
  commands.push("cast", "check", "retry", "stop");
  assert.equal(await view.retry({ recordingCheck: "pending" }), "check");
  assert.equal(await view.retry({ recordingCheck: "unavailable", outsideWindow: true }), "retry");
  assert.equal(await view.retry({ recordingCheck: "occupied" }), "stop");
  assert.equal(commands.length, 0);
  const cancelled = holderTerminal(
    async () => {
      throw Error("quit");
    },
    (line) => output.push(line),
  );
  await assert.rejects(cancelled.approve(ballot, "yes"), /quit/);
}

try {
  await dialog();
  mkdirSync(folder);
  chmodSync(folder, 0o755);
  refuse(folder);
  chmodSync(folder, 0o700);
  const link = join(root, "linked");
  symlinkSync(folder, link);
  refuse(link);
  assert.deepEqual(readdirSync(folder), []);
  refuse(folder, "--recover");
  await exercise("cancel");
  rmSync(folder, { recursive: true });
  mkdirSync(folder, { mode: 0o700 });
  await exercise("invalid");
  // The spent holder folder cannot silently be reused by a fresh device.
  const key = readFileSync(keyPath);
  refuse(folder);
  const retry = join(folder, "retry.sqlite");
  const marker = randomBytes(32);
  writeFileSync(retry, marker, { mode: 0o600 });
  await exercise("recover");
  assert.deepEqual(readFileSync(retry), marker);
  assert.deepEqual(readFileSync(keyPath), key);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log("Voter terminal checked enrollment, assignment, cancellation and safe ballot review.");
