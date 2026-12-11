// Check the reply against the SVO1 envelope. Lean verifies the witnessed
// admission history and binds each opening body to its row in log order.
import { admissionShape, digest, object, within } from "./admission-response.ts";

export const MAX_OPENING_RESPONSE_BYTES: number = 8192;

export function openingShape(bytes: Uint8Array): { size: number; count: number } {
  const invalid = { size: -1, count: -1 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x53564f31) return invalid;
  const count = view.getUint32(4);
  const end = 12 + view.getUint32(8);
  if (count > 128 || end > bytes.byteLength || end < 52 || view.getUint32(12) !== 0x53564131)
    return invalid;

  let offset = end;
  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.byteLength) return invalid;
    offset += 4 + view.getUint32(offset);
  }
  if (offset !== bytes.byteLength) return invalid;
  return { size: admissionShape(bytes.subarray(12, end)).size, count };
}

function report(x: unknown, { size, count }: ReturnType<typeof openingShape>): boolean {
  if (!object(x) || Object.keys(x).length !== 6 || !digest(x["root"]) ||
      !within(size, 256) || size === 0 || x["size"] !== size || !within(count, Math.min(128, size)))
    return false;
  const guardians = x["guardians"], threshold = x["threshold"], zeros = x["zeroReports"];
  if (!Array.isArray(guardians) || !Array.isArray(zeros) ||
      guardians.length + zeros.length !== count || !within(threshold, 64) || threshold < 2 ||
      x["quorum"] !== (guardians.length >= threshold)) return false;
  const seen = new Set<number>();
  for (const id of guardians as unknown[]) {
    if (!within(id, 64) || id === 0 || seen.has(id)) return false;
    seen.add(id);
  }
  let previous = -1;
  for (const row of zeros as unknown[]) {
    if (!object(row) || Object.keys(row).length !== 2 || !within(row["position"], size - 1) ||
        row["position"] <= previous || !within(row["size"], row["position"])) return false;
    previous = row["position"];
  }
  return true;
}

export function openingResponse(value: unknown, shape: ReturnType<typeof openingShape>,
  status?: number | null): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= MAX_OPENING_RESPONSE_BYTES) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
      if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
        return value;
      if ((status === undefined || status === 0) && !/[\r\n]/.test(text) && report(JSON.parse(text), shape))
        return value;
    } catch {
      // Both invalid UTF-8 and invalid JSON are transport failures.
    }
  }
  throw Error("invalid-opening-response");
}
