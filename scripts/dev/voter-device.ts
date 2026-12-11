// A separate terminal for the second voter in a synthetic poll. Only the
// public key and enrollment proof are handed back to the organizer.
import { lstat, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { openTestDevice, type TestDevice } from "../../remote/format2/device.ts";
import type { EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";
import { checkDeviceAssignment } from "../../remote/format2/recording.ts";
import { readOriginalAssignmentInput } from "../../ui/format2-voter/assignment.ts";
import { answerEnrollment, enrollmentKey } from "./enrollment-files.ts";
import { privateFolder, readRequestFile } from "./file-signer.ts";
import { runHolderVote } from "./holder-vote.ts";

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

async function assignment(prompt: Prompt, scope: EnrollmentScope, publicKey: Uint8Array) {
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
      const { file, expected, handle } = await assignment(prompt, scope, device.publicKey);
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

async function run(folder: string, prompt: Prompt, recover: boolean, signal: AbortSignal) {
  const initial = await privateFolder(folder);
  if (recover) {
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
    const key = enrollmentKey(device);
    console.log("Public key " + (await save("enrollment-key.bin", key.bytes)));
    console.log("Public key SHA-256 " + key.digest);
    console.log(
      "Use independently confirmed codes and digests. Input stays hidden. Keep this terminal open to vote. Type quit to destroy the test key.",
    );
    const { proof, scope } = await enroll(device, prompt, signal);
    console.log("Enrollment proof " + (await save("enrollment-proof.bin", proof)));
    return bind(device, scope, prompt, signal);
  }

  // Recovery can check or submit a saved packet, never obtain a fresh key.
  signal.throwIfAborted();
  const device = recover ? undefined : await openTestDevice();
  try {
    const { file, expected } = device ? await provision(device) : await handoff(prompt);
    const origin = await prompt("Voter site");
    await checkFolder();
    signal.throwIfAborted();
    await runHolderVote({
      signal,
      device,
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

// A tty with no readline output or history keeps pasted values off the screen.
const quit = Error("quit");
async function terminal(folder: string, recover: boolean) {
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
      recover,
      controller.signal,
    );
  } finally {
    stop();
  }
}

process.umask(0o077);
const recover = process.argv[2] === "--recover";
const folder = process.argv[recover ? 3 : 2];
if (
  process.argv.length !== (recover ? 4 : 3) ||
  !folder ||
  /[\p{C}\p{Zl}\p{Zp}]/u.test(resolve(folder))
) {
  console.error("Usage: node scripts/dev/voter-device.ts [--recover] PRIVATE_FOLDER");
  process.exitCode = 2;
} else {
  try {
    await terminal(resolve(folder), recover);
  } catch (error) {
    if (error !== quit) {
      console.error(
        "Could not finish. Check the private folder, assignment and voter site. Keep the folder for --recover if a ballot may have been sent.",
      );
      process.exitCode = 1;
    }
  }
}
