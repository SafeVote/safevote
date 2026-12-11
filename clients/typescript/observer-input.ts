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
