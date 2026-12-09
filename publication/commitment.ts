// What SafeVote publishes outside its own systems, and nothing more.
//
// A publication commitment names one election, one stage and one existing
// 32-byte digest. It is a fixed-size public value: the canonical encoding is
// exactly 92 bytes and has no room for a voter, a key, a choice or free text.
// This module computes no new hash of a ballot record. It wraps the digests the
// verified pipeline already produces:
//
//   opened      the election pin, H("config", J(config)) from docs/box-wire.md
//   checkpoint  the witness message of a live statement, as signed by
//               remote/witness-state.ts: SHA-256("SafeVote/live-1\0" || J(statement))
//   final       the commitment in the safevote-final-1 manifest printed by
//               deploy/release.ts and built by deploy/commitment.ts
//
// The anchor is SHA-256 over the canonical encoding. It is the single value an
// external log or ledger carries. No network, database or key is used here.
import { createHash } from "node:crypto";

declare const digestBrand: unique symbol;
/** Exactly 64 lowercase hexadecimal characters: one SHA-256 output. */
export type Digest = string & { readonly [digestBrand]: "sha256-hex" };

export const commitmentFormat = "safevote-publication-1";
export const stages = ["opened", "checkpoint", "final"] as const;
export type Stage = (typeof stages)[number];

/**
 * The complete public shape. Every field is a literal, a digest or a bounded
 * count. Publication time is deliberately absent: it belongs to each target's
 * receipt, so independent publishers derive the same anchor.
 */
export interface Commitment {
  readonly format: typeof commitmentFormat;
  readonly stage: Stage;
  /** Election pin. It already binds the configuration and the roll digest. */
  readonly pin: Digest;
  /** Retained admissions covered by a checkpoint. Zero for opened and final. */
  readonly position: number;
  /** The existing digest for this stage. Equal to the pin when opened. */
  readonly digest: Digest;
}

const domain = Buffer.from("SafeVote/publication-1\0", "utf8");
const stageByte: Readonly<Record<Stage, number>> = { opened: 1, checkpoint: 2, final: 3 };
const maximumPosition = 0xffffffff;
/** Length in bytes of the canonical encoding. */
export const encodedLength: number = domain.length + 1 + 32 + 4 + 32;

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
  for (const [k, v] of Object.entries(value)) out[k] = v;
  return out;
}

/** An array of exactly the expected length, with untyped members. */
export function tuple(value: unknown, length: number, code: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length !== length) fail(code);
  const items: readonly unknown[] = value;
  return items;
}

export function count(value: unknown, code: string, maximum: number = maximumPosition): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum
    ? value
    : fail(code);
}

function isStage(value: unknown): value is Stage {
  return stages.some((s) => s === value);
}

const commitmentKeys = ["format", "stage", "pin", "position", "digest"] as const;

/**
 * The runtime gate every publisher and verifier passes through. Anything that
 * is not exactly the fixed public shape is rejected, including a well-formed
 * commitment carrying one extra property.
 */
export function parseCommitment(value: unknown): Commitment {
  const code = "invalid-commitment";
  const r = exactRecord(value, commitmentKeys, code);
  const stage = r["stage"];
  if (r["format"] !== commitmentFormat || !isStage(stage)) fail(code);
  const pin = digest(r["pin"], code);
  const subject = digest(r["digest"], code);
  const position = count(r["position"], code);
  if (stage !== "checkpoint" && position !== 0) fail(code);
  if (stage === "opened" && subject !== pin) fail(code);
  return { format: commitmentFormat, stage, pin, position, digest: subject };
}

/**
 * Canonical bytes:
 *   UTF8("SafeVote/publication-1") || 0x00 || stage (1 byte: 1 opened, 2 checkpoint, 3 final)
 *   || pin (32 raw bytes) || position (4 bytes, big-endian) || digest (32 raw bytes)
 */
export function encodeCommitment(value: Commitment): Buffer {
  const c = parseCommitment(value);
  const position = Buffer.alloc(4);
  position.writeUInt32BE(c.position);
  const bytes = Buffer.concat([
    domain,
    Buffer.from([stageByte[c.stage]]),
    Buffer.from(c.pin, "hex"),
    position,
    Buffer.from(c.digest, "hex"),
  ]);
  return bytes.length === encodedLength ? bytes : fail("invalid-commitment");
}

export function decodeCommitment(bytes: Uint8Array): Commitment {
  const code = "invalid-encoding";
  const b = Buffer.from(bytes);
  if (b.length !== encodedLength || !b.subarray(0, domain.length).equals(domain)) fail(code);
  let at = domain.length;
  const tag = b.readUInt8(at++);
  const stage = stages.find((s) => stageByte[s] === tag) ?? fail(code);
  const pin = b.toString("hex", at, (at += 32));
  const position = b.readUInt32BE(at);
  const subject = b.toString("hex", at + 4, at + 36);
  return parseCommitment({ format: commitmentFormat, stage, pin, position, digest: subject });
}

/** The single 32-byte value an external target carries for this commitment. */
export function anchorOf(value: Commitment): Digest {
  return digest(createHash("sha256").update(encodeCommitment(value)).digest("hex"));
}

/** One canonical JSON spelling, with a fixed key order, for files and logs. */
export function commitmentJson(value: Commitment): string {
  const c = parseCommitment(value);
  return JSON.stringify({
    format: c.format,
    stage: c.stage,
    pin: c.pin,
    position: c.position,
    digest: c.digest,
  });
}

/** Election opened and roster locked: the pin is the existing digest. */
export function fromElectionPin(pin: unknown): Commitment {
  const p = digest(pin, "invalid-pin");
  return parseCommitment({
    format: commitmentFormat,
    stage: "opened",
    pin: p,
    position: 0,
    digest: p,
  });
}

const decimal = (value: unknown, code: string): number => {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,9})$/.test(value)) fail(code);
  return count(Number(value), code);
};

/**
 * A live-prefix checkpoint. Takes the witnessed statement
 * `[["sv-live-1", pin, generation, phase, retained, head, nonce, successor], close, boardHash, turnout]`
 * and publishes the same 32-byte message the witnesses signed. This function
 * checks shape only. Verify the witness quorum first with
 * `node deploy/recovery.ts verify`.
 */
export function fromLiveStatement(statement: unknown): Commitment {
  const code = "invalid-statement";
  const [request, close, boardHash, turnout] = tuple(statement, 4, code);
  const [tag, pin, generation, phase, retained, head, nonce, successor] = tuple(request, 8, code);
  if (tag !== "sv-live-1" || (phase !== "live" && phase !== "handoff")) fail(code);
  if (phase === "handoff" ? !isDigest(successor) : successor !== "") fail(code);
  if (decimal(generation, code) < 1) fail(code);
  const position = decimal(retained, code);
  if (decimal(turnout, code) > position) fail(code);
  for (const value of [head, nonce, close, boardHash]) digest(value, code);
  const message = createHash("sha256")
    .update("SafeVote/live-1\0")
    .update(JSON.stringify(statement))
    .digest("hex");
  return parseCommitment({
    format: commitmentFormat,
    stage: "checkpoint",
    pin: digest(pin, code),
    position,
    digest: message,
  });
}

/**
 * The final close. Takes the `safevote-final-1` manifest from deploy/release.ts,
 * recomputes its domain-separated commitment from the pin, close and record
 * hash, and publishes that commitment unchanged.
 */
export function fromFinalManifest(manifest: unknown): Commitment {
  const code = "invalid-manifest";
  const r = exactRecord(manifest, ["kind", "pin", "close", "recordHash", "commitment"], code);
  if (r["kind"] !== "safevote-final-1") fail(code);
  const pin = digest(r["pin"], code);
  const close = digest(r["close"], code);
  const recordHash = digest(r["recordHash"], code);
  const expected = createHash("sha256")
    .update("SafeVote/final-1\0")
    .update(Buffer.from(pin + close + recordHash, "hex"))
    .digest("hex");
  if (r["commitment"] !== expected) fail("manifest-commitment-mismatch");
  return parseCommitment({
    format: commitmentFormat,
    stage: "final",
    pin,
    position: 0,
    digest: expected,
  });
}
