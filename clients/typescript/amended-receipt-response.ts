// Transport validation only. Lean looks up the saved tracker and revision after
// replaying the entire amended tally under the caller's two original pins.
import { digest, object, within } from "./admission-response.ts";
import { tallyLimit } from "./tally-response.ts";

export const selectorBytes = 36;
export interface AmendedReceipt {
  status: "missing" | "mismatch" | "excluded" | "selected" | "selected-empty";
  parts: string[];
  unchecked: string[];
  root: string;
  size: number;
}

function tokenList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id: unknown) => typeof id === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(id));
}
export function isAmendedReceipt(report: unknown): report is AmendedReceipt {
  if (!object(report) || Object.keys(report).length !== 5 || !digest(report["root"]) || !within(report["size"], 512) ||
      !tokenList(report["parts"]) || report["parts"].length > 256 ||
      !tokenList(report["unchecked"])) return false;
  switch (report["status"]) {
    case "selected": return report["parts"].length > 0;
    case "selected-empty": case "missing": case "mismatch": case "excluded": return !report["parts"].length;
    default: return false;
  }
}
export function amendedReceiptResponse(value: unknown, size: number, status?: number | null): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= tallyLimit) {
    const text = new TextDecoder("utf-8", {fatal:true}).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text)) return value;
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text)) {
      const report: unknown = JSON.parse(text);
      if (isAmendedReceipt(report) && report.size === size) return value;
    }
  }
  throw Error("invalid-amended-receipt-response");
}
