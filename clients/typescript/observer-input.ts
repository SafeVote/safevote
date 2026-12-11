// The caller prepends the independently supplied trust code to an SVJ1 file.
// Only Lean authenticates the attestation and the full SVA1 remainder.
import { tallyLimit } from "./tally-response.ts";

export const observerCodeBytes = 32;
const header = observerCodeBytes + 8;
const attestationLimit = 8192;
export const observerLimit: number = 8 + attestationLimit + tallyLimit;
const policyBytes = 24;
export const observerRecencyLimit: number = policyBytes + observerCodeBytes + observerLimit;

/** Prefix an independently chosen clock and window (integer seconds) to a
 * trust code and SVJ1 bundle. Only Lean decides whether the time is recent. */
export function observerRecencyPacket(
  now: number, maxAge: number, futureSkew: number, packet: Uint8Array,
): Uint8Array {
  const fields = [now, maxAge, futureSkew];
  if (!fields.every(n => Number.isSafeInteger(n) && n >= 0) ||
      !(packet instanceof Uint8Array) || packet.byteLength > observerRecencyLimit - policyBytes)
    throw RangeError("invalid observer recency input");
  const result = new Uint8Array(policyBytes + packet.byteLength);
  const view = new DataView(result.buffer);
  fields.forEach((n, i) => view.setBigUint64(i * 8, BigInt(n)));
  result.set(packet, policyBytes);
  return result;
}

export function observerHistoryOffset(packet: Uint8Array): number | undefined {
  if (packet.byteLength < header || packet.byteLength > observerCodeBytes + observerLimit) return;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const length = view.getUint32(observerCodeBytes + 4);
  const offset = header + length;
  const remaining = packet.byteLength - offset;
  if (
    view.getUint32(observerCodeBytes) !== 0x53564a31 || // SVJ1
    !length ||
    length > attestationLimit ||
    remaining < 4 ||
    remaining > tallyLimit ||
    view.getUint32(offset) !== 0x53564131 // SVA1
  ) return;
  return offset;
}

export const observerReplyLimit: number = 7 + 128;

export function observerShape(mode: "test" | "live", input: Uint8Array): boolean {
  return mode === "test" && observerHistoryOffset(input) !== undefined;
}

export function observerRecencyShape(mode: "test" | "live", input: Uint8Array): boolean {
  if (input.byteLength < policyBytes || !observerShape(mode, input.subarray(policyBytes))) return false;
  const view = new DataView(input.buffer, input.byteOffset, policyBytes);
  for (let offset = 0; offset < policyBytes; offset += 8)
    if (view.getBigUint64(offset) > BigInt(Number.MAX_SAFE_INTEGER)) return false;
  return true;
}

// Node also receives an exit status. A successful reply needs plausible
// framing and the complete, exact verdict on both transports.
function reply(value: unknown, shape: boolean | undefined, status: number | undefined, recency: boolean): Uint8Array {
  if (value instanceof Uint8Array && value.length <= observerReplyLimit) {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text)) return value;
    const accepted = recency
      ? text === '{"check":"recent"}' || text === '{"check":"outside-window"}'
      : text === '{"check":"authenticated"}';
    if ((status === undefined || status === 0) && shape && accepted) return value;
  }
  throw Error("invalid observer reply");
}

export function observerResponse(value: unknown, shape: boolean | undefined, status?: number): Uint8Array {
  return reply(value, shape, status, false);
}

export function observerRecencyResponse(value: unknown, shape: boolean | undefined, status?: number): Uint8Array {
  return reply(value, shape, status, true);
}

// The independent approval fingerprint precedes the exact office file.
export const approvalFileLimit = 8192;
export const approvalReplyLimit = 1024;
export function approvalShape(mode: "test" | "live", input: Uint8Array): string | undefined {
  if (mode !== "test" || input.length <= 32 || input.length > 32 + approvalFileLimit) return;
  return Array.from(input.subarray(0, 32), (n) => n.toString(16).padStart(2, "0")).join("");
}

// Bound and decode Lean's reply at each transport boundary. Only Lean
// interprets the signed handout, reconstructs its notices and checks keys.
export interface VerifiedApproval {
  expected: { identity: string; source: string; observerCode: string };
  revision: number;
  officeKey: string;
  previous: string | undefined;
}

export function approvalReport(value: Uint8Array, expected: string | undefined): VerifiedApproval {
  if (value.length > approvalReplyLimit || !expected) throw Error("invalid observer approval");
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
  const r: unknown = JSON.parse(text);
  if (
    !r || typeof r !== "object" ||
    !("check" in r) || r.check !== "observer-approval" ||
    !("fingerprint" in r) || r.fingerprint !== expected ||
    !("identity" in r) || typeof r.identity !== "string" || !/^[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}$/.test(r.identity) ||
    !("source" in r) || typeof r.source !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(r.source) ||
    !("observerCode" in r) || typeof r.observerCode !== "string" || !/^[a-f0-9]{64}$/.test(r.observerCode) ||
    !("officeKey" in r) || typeof r.officeKey !== "string" || !/^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(r.officeKey) ||
    !("revision" in r) || typeof r.revision !== "number" || !Number.isSafeInteger(r.revision) || r.revision < 1 ||
    !("previous" in r) || typeof r.previous !== "string" ||
    (r.revision === 1 ? r.previous !== "" : !/^[a-f0-9]{64}$/.test(r.previous))
  ) throw Error("invalid observer approval");
  const { check, fingerprint, identity, observerCode, officeKey, previous, revision, source } = r;
  if (JSON.stringify({ check, fingerprint, identity, observerCode, officeKey, previous, revision, source }) !== text)
    throw Error("invalid observer approval");
  return { expected: { identity, source, observerCode }, revision, officeKey, previous: previous || undefined };
}

export function approvalResponse(value: unknown, shape: string | undefined, status?: number): Uint8Array {
  if (value instanceof Uint8Array && value.length <= approvalReplyLimit) {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text)) return value;
    if (status === undefined || status === 0) {
      approvalReport(value, shape);
      return value;
    }
  }
  throw Error("invalid observer approval");
}
