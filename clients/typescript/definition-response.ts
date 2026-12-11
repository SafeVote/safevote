import { readAmendmentReview, version } from "./definition-review.ts";
// Check only the transport envelope. All protocol decisions belong to Lean.
export function definitionShape(input: Uint8Array): { entryCount: number; amendmentCount: number } {
  if (input.byteLength < 20) return { entryCount: 0, amendmentCount: 0 };
  const data = new DataView(input.buffer, input.byteOffset, 20);
  return { entryCount: data.getUint32(8), amendmentCount: data.getUint32(16) };
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function digest(value: unknown): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function epoch(value: Record<string, unknown>): boolean {
  return version(value["version"]) && digest(value["definition"]) && digest(value["stateDigest"]);
}
export function definitionResponse(
  value: unknown,
  entryCount: number,
  amendmentCount: number,
  status?: number | null,
): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= 16 * 1024 * 1024) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return value;
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text)) {
      const result: unknown = JSON.parse(text);
      if (
        object(result) &&
        epoch(result) &&
        digest(result["root"]) &&
        version(result["lockedVersion"]) &&
        version(result["oldest"]) &&
        entryCount > 0 &&
        entryCount <= 4096 &&
        amendmentCount <= 64 &&
        result["size"] === entryCount &&
        result["state"] === amendmentCount &&
        Array.isArray(result["amendments"]) &&
        result["amendments"].length === amendmentCount
      ) {
        readAmendmentReview(result, amendmentCount);
        return value;
      }
    }
  }
  throw Error("invalid-definition-response");
}
