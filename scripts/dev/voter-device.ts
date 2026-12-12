// A separate terminal for the second voter in a synthetic poll. Only the
// public key and enrollment proof are handed back to the organizer.
import { lstat, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  openRetainableTestDevice,
  openTestDevice,
  type TestDevice,
} from "../../remote/format2/device.ts";
import type { EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";
import { checkDeviceAssignment } from "../../remote/format2/recording.ts";
import { readOriginalAssignmentInput } from "../../ui/format2-voter/assignment.ts";
import { answerEnrollment, enrollmentKey } from "./enrollment-files.ts";
import { privateFolder, readRequestFile } from "./file-signer.ts";
import {
  resumeHolderKey,
  retainHolderKey,
  SavedBallotError,
  SavedKeyError,
  UnlockFolderError,
} from "./holder-key.ts";
import { EmptyRecoveryError, runHolderVote } from "./holder-vote.ts";

type Mode = "temporary" | "--keep" | "--resume" | "--recover";
type Prompt = (question: string) => Promise<string>;

async function enroll(device: TestDevice, prompt: Prompt, signal: AbortSignal) {
  for (;;) {
    const path = await prompt("Enrollment request file");
    const scope = {
      definition: await prompt("Approved definition"),
      roll: await prompt("Approved roll"),
      code: await prompt("Approved election code"),
    };
    const digest = await prompt("Enrollment digest");
    if ((await prompt("Type enroll to approve")) !== "enroll") continue;
    try {
      const request = await readRequestFile(path);
      const proof = await answerEnrollment(device, scope, digest, request, signal);
      return { proof, scope };
    } catch {
      signal.throwIfAborted();
      console.log("Enrollment refused. Check the request and the independently approved values.");
    }
  }
}

async function handoff(prompt: Prompt) {
  const path = await prompt("Private assignment file");
  const expected = await prompt("Assignment code");
  const bytes = await readRequestFile(path, 46 * 1024 * 1024);
  const file = new File([Uint8Array.from(bytes)], "assignment.json");
  return { file, expected };
}

async function checkedAssignment(prompt: Prompt, scope: EnrollmentScope, publicKey: Uint8Array) {
  const { file, expected } = await handoff(prompt);
  const { pins, input } = await readOriginalAssignmentInput(file, expected);
  if (pins.definition !== scope.definition || pins.election !== scope.code) throw Error();
  // Binding is permanent for this key. Authenticate its roster entry before
  // asking for approval so a misdelivered file can be corrected in place.
  await checkDeviceAssignment(pins, input.evidence, input.handle, input.credential, publicKey);
  return { file, expected, handle: input.handle };
}

async function bind(
  device: TestDevice,
  scope: EnrollmentScope,
  prompt: Prompt,
  signal: AbortSignal,
) {
  for (;;) {
    try {
      const { file, expected, handle } = await checkedAssignment(prompt, scope, device.publicKey);
      if ((await prompt("Type bind to approve")) !== "bind") continue;
      signal.throwIfAborted();
      await device.bind(scope.code, handle);
      signal.throwIfAborted();
      return { file, expected };
    } catch (error) {
      signal.throwIfAborted();
      if (error === quit) throw error;
      console.log(
        "Assignment refused. Check that the file and its separate code belong to this key and election.",
      );
    }
  }
}

interface TerminalOptions {
  mode: Mode;
  checkpoint: boolean;
  guarded: boolean;
  connected: boolean;
  paired: boolean;
  custodian: boolean;
}

async function observerCopy(prompt: Prompt, signal: AbortSignal) {
  const path = await prompt("Custodian channel identity folder");
  const input = await prompt("Custodian port");
  if (!/^[1-9][0-9]{0,4}$/.test(input) || Number(input) > 65535) throw Error("invalid-port");
  signal.throwIfAborted();
  const { readHolderIdentity } = await import("./holder-identity.ts");
  const { fetchObserver } = await import("./observer-delivery.ts");
  const identity = await readHolderIdentity(path);
  try {
    return await fetchObserver(identity, Number(input), signal);
  } finally {
    identity.key.fill(0);
  }
}

async function run(folder: string, prompt: Prompt, options: TerminalOptions, signal: AbortSignal) {
  const { mode, checkpoint, guarded, connected, paired, custodian } = options;
  const initial = await privateFolder(folder);
  if (mode === "--recover" || mode === "--resume") {
    const pending = await lstat(join(folder, "retry.sqlite"));
    if (!pending.isFile()) throw Error();
  } else if ((await readdir(folder)).length) throw Error();
  async function checkFolder() {
    const current = await privateFolder(folder);
    if (initial.dev !== current.dev || initial.ino !== current.ino) throw Error();
  }
  async function save(name: string, bytes: Buffer) {
    await checkFolder();
    signal.throwIfAborted();
    const path = join(folder, name);
    await writeFile(path, bytes, { mode: 0o600, flag: "wx", flush: true });
    return path;
  }

  async function provision(device: TestDevice) {
    if (paired) {
      console.log(
        "Keep this terminal open while the organizer enrolls your device. Type quit to stop.",
      );
      try {
        const { pairHolder } = await import("./holder-pairing.ts");
        const assignment = await pairHolder(device, prompt, signal, async (file) => {
          const bytes = Buffer.from(await file.arrayBuffer());
          try {
            await save("assignment.json", bytes);
          } finally {
            bytes.fill(0);
          }
        });
        console.log("Private assignment file " + join(folder, "assignment.json"));
        console.log("Keep this assignment code separately: " + assignment.expected);
        return assignment;
      } catch (error) {
        signal.throwIfAborted();
        throw error;
      }
    }
    const key = enrollmentKey(device);
    console.log("Public key " + (await save("enrollment-key.bin", key.bytes)));
    console.log("Public key SHA-256 " + key.digest);
    console.log(
      mode === "--keep"
        ? "Keep this terminal open until the key is saved. Confirm codes separately. Keep the unlock folder private and separate from your voting files."
        : "Use independently confirmed codes and digests. Input stays hidden. Keep this terminal open to vote. Type quit to destroy the test key.",
    );
    const { proof, scope } = await enroll(device, prompt, signal);
    console.log("Enrollment proof " + (await save("enrollment-proof.bin", proof)));
    return bind(device, scope, prompt, signal);
  }

  // Keyless recovery never opens the vault, even if retained files exist.
  signal.throwIfAborted();
  let device: Pick<TestDevice, "sign" | "close"> | undefined;
  try {
    let assignment: Awaited<ReturnType<typeof handoff>>;
    if (mode === "--recover") {
      assignment = await handoff(prompt);
    } else if (mode === "--resume") {
      assignment = await handoff(prompt);
      await checkFolder();
      device = await resumeHolderKey(
        { ...assignment, folder, signal },
        async () => {
          if (!(await lstat(join(folder, "device.sqlite"))).isFile()) throw Error();
          const path = await prompt("Unlock folder");
          await checkFolder();
          return path;
        },
        checkpoint
          ? async () => {
              const path = await prompt("Checkpoint folder");
              await checkFolder();
              return path;
            }
          : undefined,
        guarded
          ? async () => {
              const reviewer = await prompt("Restart reviewer key");
              const signature = await prompt("Restart approval");
              await checkFolder();
              return { reviewer, signature };
            }
          : undefined,
      );
    } else if (mode === "--keep") {
      const fresh = await openRetainableTestDevice();
      device = fresh;
      assignment = await provision(fresh);
      for (;;) {
        const unlockFolder = await prompt("Unlock folder");
        const extra = checkpoint ? { checkpointFolder: await prompt("Checkpoint folder") } : {};
        const reviewer = guarded ? await prompt("Restart reviewer key") : undefined;
        if (reviewer !== undefined && !/^[0-9a-f]{64}$/.test(reviewer)) {
          console.log("Check the reviewer's 64 lowercase hexadecimal characters and try again.");
          continue;
        }
        await checkFolder();
        try {
          const request = await retainHolderKey(fresh, {
            ...assignment,
            folder,
            unlockFolder,
            ...extra,
            ...(reviewer && { reviewer }),
            signal,
          });
          signal.throwIfAborted();
          if (request) console.log("Restart request " + request);
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof UnlockFolderError)) throw new SaveInterrupted();
          console.log(
            checkpoint
              ? "Use two different empty, private, writable folders. Keep all three folders separate. Keep this terminal open and try again."
              : "Check the path. Use an empty, private, writable folder separate from your voting files. Keep this terminal open and try again.",
          );
        }
      }
      signal.throwIfAborted();
      console.log(
        guarded
          ? "Signing key saved. Use --resume --guarded before signing or --recover after a submission."
          : checkpoint
            ? "Signing key saved. Keep all three folders separate. Use --resume --checkpoint before signing or --recover after a submission."
            : "Signing key saved. Keep the unlock folder separate. Use --resume before signing or --recover after a submission.",
      );
    } else {
      const fresh = await openTestDevice();
      device = fresh;
      assignment = await provision(fresh);
    }
    const { file, expected } = assignment;
    const origin = await prompt("Voter site");
    await checkFolder();
    signal.throwIfAborted();
    await runHolderVote({
      signal,
      device,
      existingSlot: mode !== "temporary",
      ...(custodian && { fetchObserver: () => observerCopy(prompt, signal) }),
      connected,
      file,
      expected,
      folder,
      origin,
      prompt,
      show: (line) => console.log(line),
    });
  } finally {
    await device?.close();
  }
}

class SaveInterrupted extends Error {}
const quit = Error("quit");

// A tty with no readline output or history keeps pasted values off the screen.
async function terminal(folder: string, options: TerminalOptions) {
  const input = createInterface({
    input: process.stdin,
    terminal: process.stdin.isTTY,
    historySize: 0,
  });
  const lines = input[Symbol.asyncIterator]();
  const controller = new AbortController();
  input.on("close", () => controller.abort(quit));
  function stop() {
    controller.abort(quit);
    input.close();
  }
  // A prompt may not be reading while the history or a signature is being
  // checked. Cancel immediately, even if another answer is already queued.
  input.on("line", (line) => {
    if (line === "quit") controller.abort(quit);
  });
  input.on("SIGINT", stop);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
  try {
    await run(
      folder,
      async (question) => {
        controller.signal.throwIfAborted();
        console.log(question);
        const line = await lines.next();
        if (controller.signal.aborted || line.done || line.value === "quit") throw quit;
        return line.value;
      },
      options,
      controller.signal,
    );
  } finally {
    stop();
  }
}

process.umask(0o077);
const args = process.argv.slice(2);
const connected = args[0] === "--connected";
if (connected) args.shift();
const paired = args[0] === "--paired";
if (paired) args.shift();
const flag = args[0];
const mode: Mode =
  flag === "--recover" || flag === "--resume" || flag === "--keep" ? flag : "temporary";
const retaining = mode === "--keep" || mode === "--resume";
const guarded = retaining && args[1] === "--guarded";
const checkpoint = guarded || (retaining && args[1] === "--checkpoint");
const custodian = mode === "--recover" && args[1] === "--custodian";
const folderIndex = mode === "temporary" ? 0 : checkpoint || custodian ? 2 : 1;
const folder = args[folderIndex];
if (
  args.length !== folderIndex + 1 ||
  (connected && mode === "--recover") ||
  (paired && (mode === "--resume" || mode === "--recover")) ||
  folder?.startsWith("--") ||
  !folder ||
  /[\p{C}\p{Zl}\p{Zp}]/u.test(resolve(folder))
) {
  console.error(
    "Usage: node scripts/dev/voter-device.ts [--connected] [--keep [--checkpoint|--guarded]|--resume [--checkpoint|--guarded]] PRIVATE_FOLDER\n       node scripts/dev/voter-device.ts --recover [--custodian] PRIVATE_FOLDER\n       node scripts/dev/voter-device.ts [--connected] --paired [--keep [--checkpoint|--guarded]] PRIVATE_FOLDER",
  );
  process.exitCode = 2;
} else {
  try {
    await terminal(resolve(folder), { mode, checkpoint, guarded, connected, paired, custodian });
  } catch (error) {
    if (error !== quit) {
      if (error instanceof SaveInterrupted)
        console.error(
          checkpoint
            ? "Could not confirm that the key was saved. Keep all three folders private. Do not replace any files. Check with the organizer before restarting."
            : "Could not confirm that the key was saved. Keep both folders private. Do not replace any files. Check with the organizer before restarting.",
        );
      else if (mode === "--recover" && error instanceof EmptyRecoveryError)
        console.error(
          "No saved ballot to resend. Check for receipt.json. If you may have typed cast and have no receipt, contact the organizer. Do not restore a backup or sign again. Only use --resume if you saved your key and stopped before approving.",
        );
      else if (mode === "--resume" && error instanceof SavedBallotError)
        console.error(
          "A saved ballot needs checking. Run --recover with this voter folder and choose check. You do not need the unlock folder. Do not sign again.",
        );
      else if (mode === "--resume" && error instanceof SavedKeyError)
        console.error(
          guarded
            ? "Could not authorize a restart. Keep all three original folders. If you may have signed, use --recover. Do not restore a backup or reuse a restart approval."
            : checkpoint
              ? "Could not open the signing key. Check all three original folders. If you may have typed cast, use --recover. Otherwise ask the organizer about fresh enrollment. Never restore a backup."
              : "Could not open the signing key. Check both original folders. If you saved with --checkpoint, use --resume --checkpoint. Keys saved before unlock-grant.sqlite was introduced cannot resume. If you may have typed cast, use --recover. Otherwise ask the organizer about fresh enrollment. Never restore a backup.",
        );
      else if (mode === "--resume")
        console.error(
          "Check the original voter folder, assignment file and assignment code. If you may have typed cast, use --recover. Keep your files private.",
        );
      else
        console.error(
          "Could not finish. Check the private folder, assignment and voter site. Keep the folder for --recover if a ballot may have been sent.",
        );
      process.exitCode = 1;
    }
  }
}
