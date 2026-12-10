// The two public election identifiers and the digest of the exact approved
// poll summary. No publication time, target data or voter fields enter the anchor.
import { createHash } from "node:crypto";
import { recoverPollArchive } from "../remote/format2/poll-archive.ts";
import type { Pins } from "../remote/format2/recording.ts";

declare const digestBrand: unique symbol;
export type Digest = string & { readonly [digestBrand]: "sha256-hex" };

export const commitmentFormat = "safevote-final-2";
export interface Commitment {
  readonly format: typeof commitmentFormat;
  readonly definition: Digest;
  readonly election: Digest;
  readonly summary: Digest;
}

const domain = Buffer.from("SafeVote/final-2\0", "utf8");
export const encodedLength: number = domain.length + 3 * 32;

/** Stop with a stable, non-sensitive reason code. Never include input values. */
export function fail(code: string): never {
  throw new Error(code);
}

export function isDigest(value: unknown): value is Digest {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export function digest(value: unknown, code = "invalid-digest"): Digest {
  return isDigest(value) ? value : fail(code);
}

/** Accept only a plain object with exactly the expected keys. */
export function exactRecord(
  value: unknown,
  keys: readonly string[],
  code: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(code);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(code);
  const found = Reflect.ownKeys(value);
  if (
    found.length !== keys.length ||
    !found.every((k) => typeof k === "string" && keys.includes(k))
  )
    fail(code);
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !("value" in field)) fail(code);
    out[key] = field.value;
  }
  return out;
}

export function count(value: unknown, code: string, maximum: number = 0xffffffff): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum
    ? value
    : fail(code);
}

function sha256(bytes: Buffer): Digest {
  return digest(createHash("sha256").update(bytes).digest("hex"));
}

/** Use the independently held summary, including its final LF. Before releasing
 * a commitment, replay the signed tally and check its pre-close size and root. */
export async function verifiedFinal(
  pins: Pins,
  retained: Buffer,
  record: Buffer,
): Promise<Commitment> {
  const definition = digest(pins?.definition, "invalid-pin");
  const election = digest(pins?.election, "invalid-pin");
  if (!Buffer.isBuffer(retained) || !retained.length || retained.length > 512)
    fail("invalid-summary");
  if (!Buffer.isBuffer(record) || !record.length || record.length > 16 * 1024 * 1024)
    fail("limits.exceeded");
  const summary = Buffer.from(retained);
  const tally = Buffer.from(record);
  try {
    await recoverPollArchive({ definition, election }, summary, tally);
  } catch (error) {
    // A JSON parser error can quote input bytes. Keep them out of public reports.
    if (error instanceof SyntaxError) fail("invalid-summary");
    throw error;
  }
  return { format: commitmentFormat, definition, election, summary: sha256(summary) };
}

/** Check the public shape only. An observer needs verifiedFinal to establish
 * that a published commitment matches an approved election record. */
export function parseCommitment(value: unknown): Commitment {
  const code = "invalid-commitment";
  const r = exactRecord(value, ["format", "definition", "election", "summary"], code);
  if (r["format"] !== commitmentFormat) fail(code);
  return {
    format: commitmentFormat,
    definition: digest(r["definition"], code),
    election: digest(r["election"], code),
    summary: digest(r["summary"], code),
  };
}

export function encodeCommitment(value: Commitment): Buffer {
  const c = parseCommitment(value);
  return Buffer.concat([
    domain,
    Buffer.from(c.definition, "hex"),
    Buffer.from(c.election, "hex"),
    Buffer.from(c.summary, "hex"),
  ]);
}

export function decodeCommitment(bytes: Uint8Array): Commitment {
  const code = "invalid-encoding";
  if (!(bytes instanceof Uint8Array) || bytes.length !== encodedLength) fail(code);
  const b = Buffer.from(bytes);
  if (!b.subarray(0, domain.length).equals(domain)) fail(code);
  const at = domain.length;
  return {
    format: commitmentFormat,
    definition: digest(b.toString("hex", at, at + 32), code),
    election: digest(b.toString("hex", at + 32, at + 64), code),
    summary: digest(b.toString("hex", at + 64), code),
  };
}

export function anchorOf(value: Commitment): Digest {
  return sha256(encodeCommitment(value));
}

/** parseCommitment constructs fields in canonical order, regardless of input order. */
export function commitmentJson(value: Commitment): string {
  return JSON.stringify(parseCommitment(value));
}
