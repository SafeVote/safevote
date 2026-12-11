// The caller prepends the independently supplied trust code to an SVJ1 file.
// Only Lean authenticates the attestation and the full SVA1 remainder.
import { tallyLimit } from "./tally-response.ts";

export const observerCodeBytes = 32;
const header = observerCodeBytes + 8;
const attestationLimit = 8192;
export const observerLimit: number = 8 + attestationLimit + tallyLimit;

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

// Node also receives an exit status. A successful reply needs plausible
// framing and the complete, exact verdict on both transports.
export function observerResponse(value: unknown, shape: boolean | undefined, status?: number): Uint8Array {
  if (value instanceof Uint8Array && value.length <= observerReplyLimit) {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text)) return value;
    if ((status === undefined || status === 0) && shape && text === '{"check":"authenticated"}') return value;
  }
  throw Error("invalid observer reply");
}
