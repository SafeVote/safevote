// A separate terminal for the second voter in a synthetic poll. Only the
// public key, enrollment proof and approved ballot signatures leave here.
import { readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { openTestDevice, type TestDevice } from "../../remote/format2/device.ts";
import type { EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";
import { readAssignmentIdentity } from "../../ui/format2-voter/assignment.ts";
import { answerEnrollment, enrollmentKey } from "./enrollment-files.ts";
import { privateFolder, readRequestFile, signFile } from "./file-signer.ts";

type Prompt = (question: string) => Promise<string>;

async function enroll(device: TestDevice, prompt: Prompt) {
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
      const proof = await answerEnrollment(device, scope, digest, request);
      return { proof, scope };
    } catch {
      console.log("Enrollment refused. Check the request and the independently approved values.");
    }
  }
}

async function assignment(path: string, code: string, scope: EnrollmentScope) {
  const bytes = await readRequestFile(path, 46 * 1024 * 1024);
  const file = new File([Uint8Array.from(bytes)], "assignment.json");
  const { pins, handle } = await readAssignmentIdentity(file, code);
  if (pins.definition !== scope.definition || pins.election !== scope.code) throw Error();
  return handle;
}

async function bind(device: TestDevice, scope: EnrollmentScope, prompt: Prompt) {
  for (;;) {
    const path = await prompt("Private assignment file");
    const code = await prompt("Assignment code");
    const handle = await assignment(path, code, scope).catch(() => undefined);
    if (!handle) {
      console.log("Assignment refused. Check the file, its separate code and the election.");
      continue;
    }
    if ((await prompt("Type bind to approve")) !== "bind") continue;
    await device.bind(scope.code, handle);
    return;
  }
}

async function run(folder: string, prompt: Prompt) {
  const initial = await privateFolder(folder);
  if ((await readdir(folder)).length) throw Error();
  async function checkFolder() {
    const current = await privateFolder(folder);
    if (initial.dev !== current.dev || initial.ino !== current.ino) throw Error();
  }
  async function save(name: string, bytes: Buffer) {
    await checkFolder();
    const path = join(folder, name);
    await writeFile(path, bytes, { mode: 0o600, flag: "wx", flush: true });
    return path;
  }

  const device = await openTestDevice();
  try {
    const key = enrollmentKey(device);
    console.log("Public key " + (await save("enrollment-key.bin", key.bytes)));
    console.log("Public key SHA-256 " + key.digest);
    console.log(
      "Use independently confirmed codes and digests. Input stays hidden. Keep this terminal open to vote. Type quit to destroy the test key.",
    );
    const { proof, scope } = await enroll(device, prompt);
    console.log("Enrollment proof " + (await save("enrollment-proof.bin", proof)));
    await bind(device, scope, prompt);
    for (;;) {
      const path = await prompt("Ballot request file");
      await checkFolder();
      try {
        const signature = await signFile(path, folder, (message) => device.sign(message), prompt);
        console.log("Signature " + signature);
      } catch (error) {
        if (error === quit) throw error;
        console.log("No signature saved. Check the request and approve only a matching digest.");
      }
    }
  } finally {
    await device.close();
  }
}

// A tty with no readline output or history keeps pasted values off the screen.
const quit = Error("quit");
async function terminal(folder: string) {
  const input = createInterface({
    input: process.stdin,
    terminal: process.stdin.isTTY,
    historySize: 0,
  });
  const lines = input[Symbol.asyncIterator]();
  let stopped = false;
  function stop() {
    stopped = true;
    input.close();
  }
  input.on("SIGINT", stop);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
  try {
    await run(folder, async (question) => {
      if (stopped) throw quit;
      console.log(question);
      const line = await lines.next();
      if (stopped || line.done || line.value === "quit") throw quit;
      return line.value;
    });
  } finally {
    stop();
  }
}

process.umask(0o077);
const folder = process.argv[2];
if (process.argv.length !== 3 || !folder || /\p{C}/u.test(resolve(folder))) {
  console.error("Usage: node scripts/dev/voter-device.ts PRIVATE_FOLDER");
  process.exitCode = 2;
} else {
  try {
    await terminal(resolve(folder));
  } catch (error) {
    if (error !== quit) {
      console.error(
        "Device unavailable. Use an empty private folder you own and check the local build.",
      );
      process.exitCode = 1;
    }
  }
}
