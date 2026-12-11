// Only the saved position, root and witnessed sizes survive into the reply
// checks. Never retain the signed ballot or tracker in this description.
import { admissionShape, digest, object, within } from "./admission-response.ts";
import { tallyLimit } from "./tally-response.ts";

export const MAX_PENDING_BYTES: number = 72 + 2 * tallyLimit;
export const MAX_PENDING_RESPONSE_BYTES: number = 256;
export const MAX_PENDING_PAIR_BYTES: number = 76 + 3 * tallyLimit;
export const MAX_PENDING_PAIR_RESPONSE_BYTES: number = 640;
export type PendingShape = { position: number; root: string; size: number; receiptQuery?: true };
export type PendingPairShape = { first: PendingShape; second: PendingShape };

function savedHeader(mode: "test" | "live", input: Uint8Array, single: boolean) {
  if (mode !== "test" || input.byteLength < 76) return;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const receiptQuery = single && (input[0] === 67 || input[0] === 72);
  const position = receiptQuery ? view.getUint16(2) : view.getUint32(0);
  const ballot = view.getUint32(68);
  if (position === 0 || position >= 256 || ballot < 4 || ballot > tallyLimit ||
      view.getUint32(72) !== 0x53564231 || 72 + ballot > input.byteLength) return;
  const root = Array.from(input.subarray(4, 36), (b) => b.toString(16).padStart(2, "0")).join("");
  return { position, root, end: 72 + ballot, receiptQuery };
}

function historyShape(saved: { position: number; root: string; receiptQuery: boolean }, history: Uint8Array) {
  if (history.length < 40 || history.length > tallyLimit ||
      new DataView(history.buffer, history.byteOffset, 4).getUint32(0) !== 0x53564131) return;
  return { position: saved.position, root: saved.root, size: admissionShape(history).size, ...(saved.receiptQuery && {receiptQuery: true as const}) };
}

export function pendingShape(mode: "test" | "live", input: Uint8Array): PendingShape | undefined {
  const saved = savedHeader(mode, input, true);
  return saved && historyShape(saved, input.subarray(saved.end));
}

export function pendingPairShape(mode: "test" | "live", input: Uint8Array): PendingPairShape | undefined {
  const saved = savedHeader(mode, input, false);
  if (!saved || saved.end + 4 > input.length) return;
  const length = new DataView(input.buffer, input.byteOffset + saved.end, 4).getUint32(0);
  const start = saved.end + 4;
  if (length > tallyLimit || start + length > input.length) return;
  const first = historyShape(saved, input.subarray(start, start + length));
  const second = historyShape(saved, input.subarray(start + length));
  return first && second ? { first, second } : undefined;
}

function report(value: unknown, shape: PendingShape): value is Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== (shape.receiptQuery ? 7 : 6) ||
      (shape.receiptQuery && typeof value["confirmed"] !== "boolean") ||
      value["position"] !== shape.position || value["size"] !== shape.size ||
      !within(shape.size, 256) || !digest(value["root"]) ||
      !within(value["revision"], 256) || value["revision"] === 0) return false;
  const finding = value["status"], resolution = value["resolution"];
  if (finding === "pending") return resolution === "unresolved" &&
    shape.size === shape.position && value["root"] === shape.root;
  if (shape.size <= shape.position) return false;
  if (finding === "exact") return resolution === "seen";
  return finding === "occupied" && (resolution === "seen" || resolution === "displaced" ||
    resolution === "changed" || resolution === "unresolved");
}

function pair(value: unknown, shape: PendingPairShape): boolean {
  if (!object(value) || Object.keys(value).length !== 4) return false;
  const first = value["first"], second = value["second"];
  if (!report(first, shape.first) || !report(second, shape.second) ||
      first["revision"] !== second["revision"]) return false;
  const a = shape.first.size, b = shape.second.size;
  const relation = value["relation"], difference = value["firstDifference"];
  // Lean compares the log entries themselves. A matching digest alone
  // cannot establish an equal prefix or bound the first disagreement.
  if (relation === "fork") return within(difference, Math.min(a, b) - 1);
  if (difference !== null) return false;
  if (relation === "same") return a === b && first["root"] === second["root"];
  return relation === "first-shorter" ? a < b : relation === "second-shorter" && b < a;
}

// The CLI supplies an exit status. Wasm has the same bytes without a status.
function checked<S>(value: unknown, shape: S | undefined, status: number | null | undefined,
  limit: number, valid: (parsed: unknown, expected: S) => boolean): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= limit) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
      if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,62}$/.test(text))
        return value;
      const parsed: unknown = JSON.parse(text);
      if ((status === undefined || status === 0) && shape && JSON.stringify(parsed) === text &&
          valid(parsed, shape)) return value;
    } catch {
      // Never include reply text or ballot inputs in a transport error.
    }
  }
  throw Error("invalid-pending-response");
}

export function pendingResponse(value: unknown, shape: PendingShape | undefined,
  status?: number | null): Uint8Array {
  return checked(value, shape, status, MAX_PENDING_RESPONSE_BYTES, report);
}

export function pendingPairResponse(value: unknown, shape: PendingPairShape | undefined,
  status?: number | null): Uint8Array {
  return checked(value, shape, status, MAX_PENDING_PAIR_RESPONSE_BYTES, pair);
}
