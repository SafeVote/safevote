// Private, independently supplied test assignment. The file is a trust input,
// not an authentication mechanism. Never fetch it from the ballot service.
import { decode } from "./transport.ts";
import { openRetry } from "./retry.ts";
import type { Assignment } from "./session.ts";
const mib = 1024 * 1024;
function bytes(text: unknown, max: number) {
  if (typeof text !== "string") throw Error("assignment");
  return decode(text, max);
}
function hash(text: unknown): string {
  if (typeof text !== "string" || !/^[0-9a-f]{64}$/.test(text)) throw Error("assignment");
  return text;
}
function unhex(text: string) {
  return Uint8Array.from({ length: 32 }, (_, i) =>
    Number.parseInt(text.slice(i * 2, i * 2 + 2), 16),
  );
}
export async function readAssignment(file: File): Promise<Assignment> {
  if (file.size < 1 || file.size > 46 * mib) throw Error("assignment");
  const text = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(
    await file.arrayBuffer(),
  );
  const data: unknown = JSON.parse(text);
  if (
    !Array.isArray(data) ||
    data.length !== 9 ||
    data[0] !== "safevote-test-assignment-1" ||
    JSON.stringify(data) !== text
  )
    throw Error("assignment");
  const definition = hash(data[1]),
    election = hash(data[2]),
    handle = hash(data[3]);
  const input = {
    pin: unhex(definition),
    code: unhex(election),
    handle: unhex(handle),
    credential: bytes(data[4], mib),
    evidence: bytes(data[5], 16 * mib),
  };
  const prior =
    data[6] === null && data[7] === null
      ? null
      : { credential: bytes(data[6], mib), evidence: bytes(data[7], 16 * mib) };
  // The same device and credential share a retry slot even if the supplied
  // history was refreshed. A changed key must not hide a pending return.
  const context = new TextEncoder().encode(JSON.stringify(data.slice(0, 5)));
  const digest = await crypto.subtle.digest("SHA-256", context);
  const scope = Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
  const key = bytes(data[8], 32);
  try {
    if (key.length !== 32) throw Error("assignment");
    return { pins: { definition, election }, input, prior, retry: await openRetry(scope, key) };
  } finally {
    key.fill(0);
  }
}
