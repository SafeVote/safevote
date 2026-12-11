// Check the complete private file against a digest supplied independently
// of the file and the ballot service. Never fetch either from that service.
import { decode } from "./transport.ts";
import { openRetry, type OpenRetryStorage } from "./retry.ts";
import { validAssignmentDigest, type Assignment } from "./session.ts";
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
async function sha256(input: BufferSource) {
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
}
async function withAssignment<T>(
  file: File,
  expected: string,
  use: (assignment: Omit<Assignment, "retry">, scope: string, key: Uint8Array) => T | Promise<T>,
): Promise<T> {
  if (!validAssignmentDigest(expected)) throw Error("assignment-mismatch");
  const size = file.size;
  if (!Number.isSafeInteger(size) || size < 1 || size > 46 * mib) throw Error("assignment");
  const raw = await file.arrayBuffer();
  if (!(raw instanceof ArrayBuffer) || raw.byteLength !== size) throw Error("assignment");
  // Decode the very same bytes that passed the comparison. A mismatch must
  // never reach the JSON reader, the retry key or the local retry store.
  const snapshot = raw.slice(0);
  if ((await sha256(snapshot)) !== expected) throw Error("assignment-mismatch");
  const text = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(snapshot);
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
  const scope = await sha256(context);
  const key = bytes(data[8], 32);
  try {
    if (key.length !== 32) throw Error("assignment");
    return await use({ pins: { definition, election }, input, prior }, scope, key);
  } finally {
    key.fill(0);
  }
}

export function readAssignment(file: File, expected: string): Promise<Assignment> {
  return withAssignment(file, expected, async (assignment, scope, key) => ({
    ...assignment,
    retry: await openRetry(scope, key),
  }));
}

/** An original-key holder cannot use a replacement assignment or its retry slot. */
export function readOriginalAssignment(
  file: File,
  expected: string,
  storage: OpenRetryStorage,
): Promise<Assignment> {
  return withAssignment(file, expected, async (assignment, scope, key) => {
    if (assignment.prior || typeof storage !== "function") throw Error("assignment");
    return { ...assignment, retry: await openRetry(scope, key, storage) };
  });
}

/** Check the complete assignment without opening storage. The original-key
 * terminal must reject a replacement before its one-time device binding. */
export function readAssignmentIdentity(
  file: File,
  expected: string,
  kind: "any" | "original" = "any",
): Promise<{ pins: Assignment["pins"]; handle: Uint8Array }> {
  return withAssignment(file, expected, ({ pins, input, prior }) => {
    if (kind === "original" && prior) throw Error("assignment");
    return { pins, handle: input.handle };
  });
}
