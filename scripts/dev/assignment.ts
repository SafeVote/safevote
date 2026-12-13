// Private test handoff. Retain the exact file across retries. Never serve it
// as a public asset or put it in a URL.
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { operatorBytes, type Pins } from "../../remote/format2/recording.ts";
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

function passkeyId(rawId: Uint8Array): string {
  if (!(rawId instanceof Uint8Array) || !rawId.length || rawId.length > 1023)
    throw Error("assignment");
  return Buffer.from(rawId).toString("base64url");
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
    !current.history.length
  )
    throw Error("assignment");
  return Buffer.from(
    JSON.stringify([
      "safevote-test-platform-assignment-1",
      ...fields(pins, handle, current, prior),
      passkeyId(rawId),
    ]),
  );
}

/** Add the voter-held authenticator ID to the exact supervised replacement.
 * Reuse its retry key so the derived file can reopen the same pending ballot. */
export function bindVotingPasskey(
  assignment: Uint8Array,
  expected: string,
  rawId: Uint8Array,
): { bytes: Buffer; code: string } {
  const mib = 1024 * 1024;
  if (!(assignment instanceof Uint8Array) || !assignment.length || assignment.length > 46 * mib)
    throw Error("assignment");
  const snapshot = Buffer.from(assignment);
  try {
    if (createHash("sha256").update(snapshot).digest("hex") !== expected)
      throw Error("assignment-mismatch");
    const id = passkeyId(rawId);
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(snapshot);
      const parsed: unknown = JSON.parse(text);
      if (!Array.isArray(parsed)) throw Error("assignment");
      const values: unknown[] = parsed;
      if (
        values.length !== 9 ||
        values[0] !== "safevote-test-assignment-1" ||
        !values
          .slice(1, 4)
          .every((pin: unknown) => typeof pin === "string" && /^[a-f0-9]{64}$/.test(pin)) ||
        JSON.stringify(values) !== text
      )
        throw Error("assignment");
      for (const index of [4, 6]) operatorBytes(values[index], mib);
      for (const index of [5, 7]) operatorBytes(values[index], 16 * mib);
      const key = operatorBytes(values[8], 32);
      const valid = key.length === 32;
      key.fill(0);
      if (!valid) throw Error("assignment");
      const bytes = Buffer.from(
        JSON.stringify(["safevote-test-platform-assignment-1", ...values.slice(1), id]),
      );
      return { bytes, code: createHash("sha256").update(bytes).digest("hex") };
    } catch {
      // A JSON parser error could quote private assignment contents.
      throw Error("assignment");
    }
  } finally {
    snapshot.fill(0);
  }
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
