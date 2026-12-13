// Private test handoff. Retain the exact file across retries. Never serve it
// as a public asset or put it in a URL.
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Pins } from "../../remote/format2/recording.ts";
interface View {
  history: Buffer;
  credential: Buffer;
}
function fields(pins: Pins, handle: Buffer, current: View, prior?: View) {
  return [
    pins.definition,
    pins.election,
    handle.toString("hex"),
    current.credential.toString("base64"),
    current.history.toString("base64"),
    prior?.credential.toString("base64") ?? null,
    prior?.history.toString("base64") ?? null,
    randomBytes(32).toString("base64"),
  ];
}
export function privateAssignment(pins: Pins, handle: Buffer, current: View, prior?: View): Buffer {
  return Buffer.from(
    JSON.stringify(["safevote-test-assignment-1", ...fields(pins, handle, current, prior)]),
  );
}

/** Deliver the authenticator's private lookup ID alongside the witnessed replacement. */
export function privatePlatformAssignment(
  pins: Pins,
  handle: Buffer,
  current: View,
  prior: View,
  rawId: Uint8Array,
): Buffer {
  if (
    !prior?.credential.length ||
    !prior.history.length ||
    !current.credential.length ||
    !current.history.length ||
    !(rawId instanceof Uint8Array) ||
    !rawId.length ||
    rawId.length > 1023
  )
    throw Error("assignment");
  return Buffer.from(
    JSON.stringify([
      "safevote-test-platform-assignment-1",
      ...fields(pins, handle, current, prior),
      Buffer.from(rawId).toString("base64url"),
    ]),
  );
}

type Device = "Primary" | "Second" | "Replacement";

// Keep the expected code in the supervisor across poll restarts. A file
// edited or replaced after issuance must never become its own authority.
export function assignmentFiles(
  folder: string,
): (name: Device, create: () => Buffer) => { path: string; code: string } {
  const codes = new Map<Device, string>();
  return (name, create) => {
    const path = join(folder, name + ".json");
    let code = codes.get(name);
    if (code === undefined) {
      const bytes = create();
      code = createHash("sha256").update(bytes).digest("hex");
      writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
      codes.set(name, code);
    }
    return { path, code };
  };
}
