// Transport validation for the result of one private Lean receipt lookup.
import { digest, object, within } from "./admission-response.ts";
import { selectorBytes } from "./amended-receipt-response.ts";
import { openTallyShape } from "./open-tally-response.ts";
import { tallyLimit } from "./tally-response.ts";

/** Snapshot the final checkpoint size for transport validation before handing
 * off the private request. The signed note follows the closed SVT1 frame in SVU1.
 * Lean checks the entire request, including malformed inputs. */
export function openReceiptSize(packet: Uint8Array): number {
  const svu = packet.subarray(selectorBytes);
  if (!openTallyShape(svu)) return -1;
  const words = new DataView(svu.buffer, svu.byteOffset, svu.byteLength);
  const noteStart = 20 + words.getUint32(16);
  if (noteStart + 4 > svu.length) return -1;
  const length = words.getUint32(noteStart);
  const end = noteStart + 4 + length;
  if (length > 1024 * 1024 || end > svu.length) return -1;
  const note = svu.subarray(noteStart + 4, end);
  const newline = note.indexOf(10);
  if (newline < 1) return -1;
  const digits = note.subarray(newline + 1, newline + 5);
  const n = digits.indexOf(10);
  if (n < 1 || (n > 1 && digits[0] === 48)) return -1;
  let size = 0;
  for (const byte of digits.subarray(0, n)) {
    if (byte < 48 || byte > 57) return -1;
    size = size * 10 + byte - 48;
  }
  return size <= 512 ? size : -1;
}

export interface ReceiptLookup {
  status: "counted" | "excluded" | "missing" | "mismatch";
  root: string;
  size: number;
  unchecked: string[];
}
export interface AdmissionReceipt {
  status: "present" | "missing" | "mismatch";
  root: string;
  size: number;
}
export function isReceiptLookup(value: unknown): value is ReceiptLookup {
  return object(value) && Object.keys(value).length === 4 && digest(value["root"]) &&
    within(value["size"], 512) &&
    (value["status"] === "counted" || value["status"] === "excluded" ||
      value["status"] === "missing" || value["status"] === "mismatch") &&
    Array.isArray(value["unchecked"]) &&
    value["unchecked"].every((id: unknown) => typeof id === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(id));
}
export function isAdmissionReceipt(value: unknown): value is AdmissionReceipt {
  return object(value) && Object.keys(value).length === 3 && digest(value["root"]) &&
    within(value["size"], 256) &&
    (value["status"] === "present" || value["status"] === "missing" || value["status"] === "mismatch");
}
function response(value: unknown, size: number, status: number | null | undefined,
  checked: (value: unknown) => value is { size: number }, error: string): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= tallyLimit) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text)) return value;
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text)) {
      const report: unknown = JSON.parse(text);
      if (checked(report) && report.size === size) return value;
    }
  }
  throw Error(error);
}
export function receiptLookupResponse(value: unknown, size: number, status?: number | null): Uint8Array {
  return response(value, size, status, isReceiptLookup, "invalid-receipt-lookup-response");
}
export function admissionReceiptResponse(value: unknown, size: number, status?: number | null): Uint8Array {
  return response(value, size, status, isAdmissionReceipt, "invalid-admission-receipt-response");
}
