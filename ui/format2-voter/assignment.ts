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
function authenticatorId(text: unknown): Uint8Array {
  // WebAuthn credential IDs contain 1–1023 bytes. Only unpadded base64url
  // is accepted; decode also checks unused trailing bits are zero.
  if (typeof text !== "string" || !text.length || text.length > 1364 || /[^A-Za-z0-9_-]/.test(text))
    throw Error("assignment");
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  return decode(base64.padEnd(4 * Math.ceil(base64.length / 4), "="), 1023);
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
// File.arrayBuffer returns a fresh copy. Both it and the digest snapshot
// contain the retry key. The File and immutable JS strings remain outside
// this best-effort cleanup.
async function verifiedText(file: File, expected: string) {
  if (!validAssignmentDigest(expected)) throw Error("assignment-mismatch");
  const size = file.size;
  if (!Number.isSafeInteger(size) || size < 1 || size > 46 * mib) throw Error("assignment");
  const raw = await file.arrayBuffer();
  if (!(raw instanceof ArrayBuffer)) throw Error("assignment");
  const source = new Uint8Array(raw);
  let snapshot: Uint8Array<ArrayBuffer>;
  try {
    if (source.length !== size) throw Error("assignment");
    snapshot = source.slice();
  } finally {
    source.fill(0);
  }
  try {
    if ((await sha256(snapshot)) !== expected) throw Error("assignment-mismatch");
    return new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(snapshot);
  } finally {
    snapshot.fill(0);
  }
}

async function withAssignment<T>(
  file: File,
  expected: string,
  use: (assignment: Omit<Assignment, "retry">, scope: string, key: Uint8Array) => T | Promise<T>,
): Promise<T> {
  const text = await verifiedText(file, expected);
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data) || JSON.stringify(data) !== text) throw Error("assignment");
  const platform = data[0] === "safevote-test-platform-assignment-1";
  if (platform ? data.length !== 10 : data[0] !== "safevote-test-assignment-1" || data.length !== 9)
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
  if (platform && !prior) throw Error("assignment");
  const selector = platform ? { rawId: authenticatorId(data[9]) } : {};
  // The same device and credential share a retry slot even if the supplied
  // history was refreshed. A changed key must not hide a pending return.
  const binding: unknown[] = data.slice(0, 5);
  binding[0] = "safevote-test-assignment-1";
  const context = new TextEncoder().encode(JSON.stringify(binding));
  const scope = await sha256(context);
  const key = bytes(data[8], 32);
  try {
    if (key.length !== 32) throw Error("assignment");
    // openRetry snapshots its key before its first await. Do not keep the
    // decoded key alive while the browser is opening storage.
    return use({ pins: { definition, election }, input, prior, ...selector }, scope, key);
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

function originalInput({ pins, input, prior }: Omit<Assignment, "retry">) {
  if (prior) throw Error("assignment");
  return { pins, input };
}

/** Check the original handoff before binding a device or opening retry storage. */
export function readOriginalAssignmentInput(
  file: File,
  expected: string,
): Promise<Pick<Assignment, "pins" | "input">> {
  return withAssignment(file, expected, originalInput);
}

/** An original-key holder cannot use a replacement assignment or its retry slot. */
export function readOriginalAssignment(
  file: File,
  expected: string,
  storage: OpenRetryStorage,
): Promise<Assignment> {
  return withAssignment(file, expected, async (assignment, scope, key) => {
    if (typeof storage !== "function") throw Error("assignment");
    return {
      ...originalInput(assignment),
      prior: null,
      retry: await openRetry(scope, key, storage),
    };
  });
}
