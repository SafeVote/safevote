// Transport validation for the result of one private Lean receipt lookup.
import { digest, object, within } from "./admission-response.ts";
import { tallyLimit } from "./tally-response.ts";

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
