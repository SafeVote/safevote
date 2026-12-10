// Validate only the transport shape. The trusted Lean module makes every
// election decision. Keep its original bytes for cross-client comparisons.
import { canvassShape } from "./canvass-response.ts";

export const tallyLimit: number = 16 * 1024 * 1024;
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function list(value: unknown, check: (v: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(check);
}
function token(value: unknown): boolean {
  return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(value);
}
function natural(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function root(value: unknown): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function group(v: unknown): boolean {
  return object(v) && natural(v["ballots"]) && list(v["totals"], natural) &&
    list(v["cells"], c => object(c) && token(c["unit"]) && token(c["category"]));
}
function contest(v: unknown): boolean {
  return object(v) && token(v["id"]) && list(v["unknown"], token) && list(v["groups"], group);
}
// Only read the framing counts needed to detect a misplaced worker reply.
// Malformed inputs must still reach Lean and receive its normal refusal.
export function tallyShape(input: Uint8Array): { size: number; contests: number } {
  if (input.byteLength < 32) return { size: -1, contests: -1 };
  const view = new DataView(input.buffer, input.byteOffset, 32);
  const contests = view.getUint32(28);
  return { size: view.getUint32(4) + contests, contests };
}
// SVX1 wraps one SVC1 packet. Snapshot its log size before a worker
// transfer, keeping the count suffix separate from the signed prefix.
export function amendedTallyShape(input: Uint8Array): ReturnType<typeof tallyShape> {
  const invalid = { size: -1, contests: -1 };
  if (input.byteLength < 12) return invalid;
  const view = new DataView(input.buffer, input.byteOffset, 12);
  const contests = view.getUint32(4);
  const end = 12 + view.getUint32(8);
  if (end > input.byteLength) return invalid;
  const { size } = canvassShape(input.subarray(12, end));
  return size < 0 ? invalid : { size: size + contests, contests };
}

export function tallyResponse(value: unknown, shape: ReturnType<typeof tallyShape>, status?: number | null): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= tallyLimit) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return value;
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text)) {
      const result: unknown = JSON.parse(text);
      if (object(result) && root(result["root"]) && root(result["canvassRoot"]) &&
          result["size"] === shape.size && natural(result["size"]) && natural(result["counted"]) &&
          Array.isArray(result["contests"]) && result["contests"].length === shape.contests &&
          list(result["votingUnknown"], token) && list(result["canvassUnknown"], token) &&
          list(result["contests"], contest)) return value;
    }
  }
  throw Error("invalid-tally-response");
}
