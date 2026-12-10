// Private test handoff. Retain the exact file across retries. Never serve it
// as a public asset or put it in a URL.
import { randomBytes } from "node:crypto";
import type { Pins } from "../../remote/format2/recording.ts";
interface View {
  history: Buffer;
  credential: Buffer;
}
export function privateAssignment(pins: Pins, handle: Buffer, current: View, prior?: View): Buffer {
  return Buffer.from(
    JSON.stringify([
      "safevote-test-assignment-1",
      pins.definition,
      pins.election,
      handle.toString("hex"),
      current.credential.toString("base64"),
      current.history.toString("base64"),
      prior?.credential.toString("base64") ?? null,
      prior?.history.toString("base64") ?? null,
      randomBytes(32).toString("base64"),
    ]),
  );
}
