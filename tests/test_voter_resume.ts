// Retain a real second-voter key, quit before entering any site, and cast
// from a new terminal. The organizer sees only the public enrollment files.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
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
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import {
  createSigningCheckpoint,
  readSigningCheckpoint,
  readVault,
} from "../remote/format2/device-vault.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { beginEnrollment } from "../remote/format2/enrollment-proof.ts";
import type { Recording } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { enrollmentScope, provisionTestElection } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { describeRules } from "../ui/i18n/rules.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { item } from "./helpers.ts";

const script = fileURLToPath(new URL("../scripts/dev/voter-device.ts", import.meta.url));
type Prompt = (expected: string, answer?: string) => Promise<void>;

function code(path: string) {
  return hash("sha256", readFileSync(path));
}

async function pendingDialog(prompt: Prompt, action: "stop" | "check") {
  await prompt("Your saved ballot is still unconfirmed.");
  await prompt(
    "Check the history, retry the exact saved ballot, or stop and keep the private folder for recovery.",
  );
  await prompt("Choose check, retry or stop", action);
}

async function exercise(
  scenario: "resume" | "lost-reply" | "spent-before-save" | "interrupted-save",
) {
  const lostReply = scenario === "lost-reply";
  const root = mkdtempSync(join(tmpdir(), "sv-voter-resume-"));
  const folder = join(root, "holder");
  const unlock = join(root, "unlock");
  const wrong = join(root, "different-unlock");
  const checkpoint = join(root, "checkpoint");
  const marker = "signing-checkpoint.sqlite";
  const folders = [folder, unlock, wrong, checkpoint];
  const assignment = join(root, "original.json");
  const refreshed = join(root, "refreshed.json");
  const unlockName = "safevote-unlock.bin";
  const grant = "unlock-grant.sqlite";
  const refusal =
    "Check the original voter folder, assignment file and assignment code. If you may have typed cast, use --recover. Keep your files private.\n";

  const keyError =
    "Could not open the signing key. Check both original folders. If you saved with --checkpoint, use --resume --checkpoint. Keys saved before unlock-grant.sqlite was introduced cannot resume. If you may have typed cast, use --recover. Otherwise ask the organizer about fresh enrollment. Never restore a backup.\n";
  const checkpointError =
    "Could not open the signing key. Check all three original folders. If you may have typed cast, use --recover. Otherwise ask the organizer about fresh enrollment. Never restore a backup.\n";
  const savedBallot =
    "A saved ballot needs checking. Run --recover with this voter folder and choose check. You do not need the unlock folder. Do not sign again.\n";
  const empty =
    "No saved ballot to resend. Check for receipt.json. If you may have typed cast and have no receipt, contact the organizer. Do not restore a backup or sign again. Only use --resume if you saved your key and stopped before approving.\n";
  const unavailable =
    "Could not finish. Check the private folder, assignment and voter site. Keep the folder for --recover if a ballot may have been sent.\n";

  async function terminal<T>(
    mode: "--keep" | "--resume" | "--recover",
    run: (prompt: Prompt) => Promise<T>,
    expectedError = "",
    withCheckpoint = lostReply && mode !== "--recover",
    crashBeforeSave = false,
  ) {
    // No key process or draft worker may run during keyless recovery.
    const guard =
      mode === "--recover" || expectedError === savedBallot
        ? [
            "--import",
            "data:text/javascript," +
              encodeURIComponent(`
      import { subscribe } from "node:diagnostics_channel";
      for (const channel of ["child_process", "worker_threads"])
        subscribe(channel, () => process.exit(91));
    `),
          ]
        : [];
    // The marker distinguishes this precise interruption from a timeout.
    const cut = join(root, "retry-cut");
    if (crashBeforeSave)
      guard.push(
        "--import",
        "data:text/javascript," +
          encodeURIComponent(`
      import { StatementSync } from "node:sqlite";
      import { writeFileSync } from "node:fs";
      const run = StatementSync.prototype.run;
      StatementSync.prototype.run = function (...args) {
        if (this.sourceSQL.startsWith("UPDATE retry SET pending=? ")) {
          writeFileSync(${JSON.stringify(cut)}, "", { flag: "wx", mode: 0o600 });
          process.kill(process.pid, "SIGKILL");
        }
        return run.apply(this, args);
      };
    `),
      );
    const child = spawn(
      process.execPath,
      [...guard, script, mode, ...(withCheckpoint ? ["--checkpoint"] : []), folder],
      {
        cwd: root,
        timeout: 120000,
        killSignal: "SIGKILL",
      },
    );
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
      if (crashBeforeSave) {
        assert.equal(await done, null);
        assert.equal(child.signalCode, "SIGKILL");
        assert(existsSync(cut));
      } else assert.equal(await done, expectedError ? 1 : 0);
      assert((await lines.next()).done, "unexpected terminal output");
      assert(errors === expectedError, "unexpected terminal error");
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
    if (scenario === "resume") {
      const existing = join(wrong, grant);
      writeFileSync(existing, "occupied", { mode: 0o600 });
      const before = snapshot();
      for (const path of ["", join(root, "missing"), folder, wrong]) {
        await prompt("Unlock folder", path);
        await prompt(
          "Check the path. Use an empty, private, writable folder separate from your voting files. Keep this terminal open and try again.",
        );
        assert(isDeepStrictEqual(snapshot(), before), "folder correction wrote a file");
      }
      rmSync(existing);
    }
    if (scenario === "interrupted-save") {
      // A conflicting destination stops the second exclusive creation, after
      // the signer has committed the unlock grant. Never try a second location.
      writeFileSync(join(folder, "device.sqlite"), "occupied", { mode: 0o600, flag: "wx" });
      await prompt("Unlock folder", unlock);
      return election;
    }
    if (lostReply) {
      const before = snapshot();
      for (const path of ["", folder, unlock, join(root, "missing")]) {
        await prompt("Unlock folder", unlock);
        await prompt("Checkpoint folder", path);
        await prompt(
          "Use two different empty, private, writable folders. Keep all three folders separate. Keep this terminal open and try again.",
        );
        assert(isDeepStrictEqual(snapshot(), before), "checkpoint correction wrote a file");
      }
    }
    await prompt("Unlock folder", unlock);
    if (lostReply) await prompt("Checkpoint folder", checkpoint);
    await prompt(
      lostReply
        ? "Signing key saved. Keep all three folders separate. Use --resume --checkpoint before signing or --recover after a submission."
        : "Signing key saved. Keep the unlock folder separate. Use --resume before signing or --recover after a submission.",
    );
    await prompt("Voter site", "quit");
    return election;
  }

  async function handoff(prompt: Prompt, path = assignment, expected = code(path)) {
    await prompt("Private assignment file", path);
    await prompt("Assignment code", expected);
  }
  async function resume(prompt: Prompt, directory = unlock, third = checkpoint) {
    await handoff(prompt);
    await prompt("Unlock folder", directory);
    if (lostReply) await prompt("Checkpoint folder", third);
  }
  function snapshot() {
    return folders.map((directory) =>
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
  async function refuse(run: (prompt: Prompt) => Promise<void>, expected = refusal) {
    const before = snapshot();
    await terminal("--resume", run, expected);
    assert(isDeepStrictEqual(snapshot(), before), "refusal changed retained files");
  }
  async function readRetry() {
    const file = new File([Uint8Array.from(readFileSync(assignment))], "assignment.json");
    const { retry } = await openHolderAssignment(file, code(assignment), folder, false);
    try {
      return await retry.read();
    } finally {
      retry.close();
    }
  }

  try {
    for (const directory of folders) mkdirSync(directory, { mode: 0o700 });
    if (scenario === "interrupted-save") {
      await terminal(
        "--keep",
        keep,
        "Could not confirm that the key was saved. Keep both folders private. Do not replace any files. Check with the organizer before restarting.\n",
      );
      assert.deepEqual(readdirSync(unlock).toSorted(), [unlockName, grant]);
      const db = new DatabaseSync(join(unlock, grant), { readOnly: true });
      try {
        assert.equal(
          db.prepare("SELECT length(digest) AS n FROM vault WHERE id=1").get()?.["n"],
          32,
        );
      } finally {
        db.close();
      }
      assert(readFileSync(join(folder, "device.sqlite")).equals(Buffer.from("occupied")));
      assert((await readRetry()) === undefined);
      await refuse(resume, keyError);
      const before = snapshot();
      await terminal("--keep", () => Promise.resolve(), unavailable);
      assert(isDeepStrictEqual(snapshot(), before), "restart changed partial setup");
      return;
    }
    const { pins, history, operators, second } = await terminal("--keep", keep);
    assert.deepEqual(readdirSync(folder).toSorted(), [
      "device.sqlite",
      "enrollment-key.bin",
      "enrollment-proof.bin",
      "retry.sqlite",
    ]);
    assert.deepEqual(readdirSync(unlock).toSorted(), [unlockName, grant]);
    assert((await readRetry()) === undefined);
    if (scenario === "resume") {
      await refuse((p) => handoff(p, refreshed));
      await refuse((p) => handoff(p, assignment, code(refreshed)));
      await refuse((p) => resume(p, wrong), keyError);
      const other = readFileSync(join(unlock, unlockName));
      assert.equal(other.length, 32);
      other.writeUInt8(other.readUInt8() ^ 1);
      writeFileSync(join(wrong, unlockName), other, { mode: 0o600 });
      copyFileSync(join(unlock, grant), join(wrong, grant));
      await refuse((p) => resume(p, wrong), keyError);
      for (const name of ["device.sqlite", "retry.sqlite"]) {
        renameSync(join(folder, name), join(root, name));
        await refuse(name === "device.sqlite" ? handoff : () => Promise.resolve());
        renameSync(join(root, name), join(folder, name));
      }

      // A single-grant rehearsal key must never be upgraded or treated as a
      // reason to authorize a replacement. Keep the test's real key separate.
      const current = join(folder, "device.sqlite");
      const original = join(root, "current-device");
      renameSync(current, original);
      copyFileSync(original, current);
      const legacy = new DatabaseSync(current);
      legacy.exec("PRAGMA application_id=0x53564456");
      legacy.close();
      renameSync(join(unlock, grant), join(root, grant));
      await refuse(resume, keyError);
      renameSync(join(root, grant), join(unlock, grant));
      renameSync(original, current);

      // Unlocking the device and stopping before review does not spend the grant.
      const before = snapshot();
      await terminal("--resume", async (prompt) => {
        await resume(prompt);
        await prompt("Voter site", "quit");
      });
      assert(isDeepStrictEqual(snapshot(), before), "cancellation changed retained files");
    }

    const rollback = [join(folder, "device.sqlite"), join(unlock, grant)];
    if (lostReply) {
      assert.deepEqual(readdirSync(checkpoint), [marker]);
      const before = snapshot();
      await terminal(
        "--resume",
        async (p) => {
          await handoff(p);
          await p("Unlock folder", unlock);
        },
        keyError,
        false,
      );
      assert(isDeepStrictEqual(snapshot(), before), "omitted checkpoint changed retained files");
      // A valid grant belonging to a different retained key cannot substitute.
      createSigningCheckpoint(wrong);
      await refuse((p) => resume(p, unlock, wrong), checkpointError);
      renameSync(join(checkpoint, marker), join(root, marker));
      await refuse(resume, checkpointError);
      renameSync(join(root, marker), join(checkpoint, marker));
      for (const [i, path] of rollback.entries()) copyFileSync(path, join(root, "unused-" + i));
    }
    const store = await openRecordingStore(join(root, "record.sqlite"), pins, history);
    const initial = await store.head();
    const { voter } = electionService(store, async (text) => operators.witness(text));
    const submissions: { recorded: Recording; bytes: Buffer }[] = [];
    const calls: string[] = [];
    let disconnect: (() => void) | undefined;
    const site = await startVoterServer({
      pins,
      voter: {
        head: voter.head,
        async cast(expected, bytes) {
          const recorded = await voter.cast(expected, bytes);
          submissions.push({ recorded, bytes: Buffer.from(bytes) });
          disconnect?.();
          disconnect = undefined;
          return recorded;
        },
      },
    });
    site.server.on("request", (request, response) => {
      if (lostReply && request.url === "/api/cast" && !calls.includes("/api/cast"))
        disconnect = () => response.destroy();
      calls.push(request.url ?? "");
    });
    try {
      const receipt = join(folder, "receipt.json");
      async function recoveryError(expected: string) {
        const before = snapshot();
        const count = calls.length;
        const moved = join(root, "offline");
        renameSync(unlock, moved);
        try {
          await terminal(
            "--recover",
            async (prompt) => {
              await prompt("Private assignment file", assignment);
              await prompt("Assignment code", code(assignment));
              await prompt("Voter site", site.origin);
            },
            expected,
          );
          assert(!existsSync(unlock));
        } finally {
          renameSync(moved, unlock);
        }
        assert.equal(calls.length, count);
        assert(isDeepStrictEqual(snapshot(), before), "recovery changed retained files");
      }
      // Verify the expected rules separately from the terminal before approving the choice.
      const shown = await holderDraft(readFileSync("build/wasm/draft.wasm")).present({
        pin: Buffer.from(pins.definition, "hex"),
        code: Buffer.from(pins.election, "hex"),
        handle: second.handle,
        credential: second.credential,
        evidence: history,
      });
      const { rules } = readPresentation(shown).ballot;
      assert(rules.known);
      const review = describeRules(rules, "en");
      assert.equal(review.amendments.length, 0);
      assert(review.lines.length > 0);
      async function approve(prompt: Prompt) {
        await resume(prompt);
        await prompt("Voter site", site.origin);
        await prompt("Election " + JSON.stringify(proposal.title));
        await prompt(review.heading);
        await prompt(review.evidence);
        for (const line of review.lines) await prompt(line);
        await prompt("Question " + JSON.stringify(proposal.question));
        await prompt('yes  "Yes"');
        await prompt('no  "No"');
        await prompt("skip  Leave this question blank");
        await prompt("Choose yes, no or skip", "no");
        await prompt('Your choice "No"');
        await prompt("Type cast to approve", "cast");
      }
      if (scenario === "spent-before-save") {
        await terminal("--resume", approve, "", false, true);
        assert(calls.length > 0 && calls.every((path) => path === "/api/head"));
        assert.equal(submissions.length, 0);
        calls.length = 0;
        await refuse(resume, keyError);
        await recoveryError(empty);
        assert.throws(() => readVault(folder), /device-vault-spent/);
        assert((await readRetry()) === undefined);
        assert(!existsSync(receipt));

        // A populated but unauthentic slot must never produce empty guidance.
        const db = new DatabaseSync(join(folder, "retry.sqlite"));
        try {
          db.exec("UPDATE retry SET pending=zeroblob(512) WHERE id=1");
        } finally {
          db.close();
        }
        await assert.rejects(readRetry(), /retry-unavailable/);
        await recoveryError(unavailable);
        assert.deepEqual(calls, []);
        assert((await store.head()).history.equals(initial.history));
        return;
      }
      // An unused key has the same empty slot. Recovery cannot tell the two
      // cases apart, and must leave the unused key available for --resume.
      if (scenario === "resume") await recoveryError(empty);
      await terminal("--resume", async (prompt) => {
        await approve(prompt);
        if (lostReply) {
          await pendingDialog(prompt, "stop");
          await prompt("Stopped. Keep the private folder if a ballot is still unconfirmed.");
        } else await prompt("Receipt " + receipt);
      });
      assert.equal(submissions.length, 1);
      assert.equal(calls.filter((name) => name === "/api/cast").length, 1);
      const { recorded, bytes } = item(submissions, 0);
      assert.throws(() => readVault(folder), /device-vault-spent/);
      if (lostReply) {
        // The witness committed before the connection was dropped. Check the
        // actual packet left by --resume, not one provisioned by the test.
        assert(!existsSync(receipt));
        const pending = await readRetry();
        assert(pending && bytes.equals(pending.submission));
        assert(Buffer.from(pending.tracker).toString("hex") === recorded.tracker);
        assert.equal(pending.head.size, initial.size);
        assert(pending.head.root === initial.root);
        // A saved packet takes priority even if the key is gone. The terminal
        // must not ask for an unlock path or start a signer or draft worker.
        const current = join(folder, "device.sqlite");
        const offlineKey = join(root, "offline-device");
        renameSync(current, offlineKey);
        await refuse(handoff, savedBallot);
        // Only the closed retry store and original assignment survive on
        // this replacement terminal. Keep the old files out of its folder.
        const previous = join(root, "previous");
        renameSync(folder, previous);
        mkdirSync(folder, { mode: 0o700 });
        copyFileSync(join(previous, "retry.sqlite"), join(folder, "retry.sqlite"));
        const recovered = await readRetry();
        assert(recovered && bytes.equals(recovered.submission));
        const moved = join(root, "offline");
        renameSync(unlock, moved);
        const away = join(root, "offline-checkpoint");
        renameSync(checkpoint, away);
        calls.length = 0;
        await terminal("--recover", async (prompt) => {
          await prompt("Private assignment file", assignment);
          await prompt("Assignment code", code(assignment));
          await prompt("Voter site", site.origin);
          await pendingDialog(prompt, "check");
          await prompt("Receipt " + receipt);
        });
        assert(!existsSync(unlock));
        assert(!existsSync(checkpoint));
        assert.deepEqual(calls, ["/api/head"]);
        assert.equal(submissions.length, 1);
        assert.deepEqual(readdirSync(folder).toSorted(), ["receipt.json", "retry.sqlite"]);
        renameSync(offlineKey, current);
        renameSync(moved, unlock);
        renameSync(away, checkpoint);
      }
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
      assert((await readRetry()) === undefined);
      await refuse(resume, lostReply ? checkpointError : keyError);
      if (lostReply) {
        // Restoring both old grants must not undo an independently kept spend.
        for (const [i, path] of rollback.entries()) copyFileSync(join(root, "unused-" + i), path);
        assert(readVault(folder).length > 0);
        assert.throws(() => readSigningCheckpoint(checkpoint), /device-vault-spent/);
        const before = calls.length;
        await refuse(resume, checkpointError);
        assert.equal(calls.length, before);
      }
      // Once a receipt is durable, an empty recovery must preserve it too.
      if (lostReply) await recoveryError(empty);
    } finally {
      await site.close();
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const flags of [
  ["--checkpoint"],
  ["--guarded"],
  ["--recover", "--guarded"],
  ["--keep", "--guarded", "--checkpoint"],
  ["--resume", "--checkpoint", "--guarded"],
  ["--recover", "--checkpoint"],
  ["--resume", "--custodian"],
  ["--paired", "--recover", "--custodian"],
  ["--custodian"],
  ["--paired", "--resume"],
  ["--paired", "--recover"],
  ["--keep", "--checkpoint", "--checkpoint"],
]) {
  const result = spawnSync(process.execPath, [script, ...flags, "private-folder"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(
    result.stderr,
    "Usage: node scripts/dev/voter-device.ts [--connected] [--keep [--checkpoint|--guarded]|--resume [--checkpoint|--guarded]] PRIVATE_FOLDER\n" +
      "       node scripts/dev/voter-device.ts --recover [--custodian] PRIVATE_FOLDER\n" +
      "       node scripts/dev/voter-device.ts [--connected] --paired [--keep [--checkpoint|--guarded]] PRIVATE_FOLDER\n",
  );
}
await exercise("interrupted-save");
await exercise("spent-before-save");
await exercise("resume");
await exercise("lost-reply");
console.log(
  "Retained voter resumed, recovered a lost reply without unlock or checkpoint files and refused reuse after rollback.",
);
