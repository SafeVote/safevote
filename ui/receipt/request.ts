// A format tag selects a Lean reader. Only its complete pinned replay can
// produce an outcome. The amended reader also takes the local receipt selector.
import { selectorBytes } from "../../clients/typescript/amended-receipt-response.ts";
import type { SavedReceipt } from "./saved.ts";

export function receiptRequest(
  record: Uint8Array,
  receipt: SavedReceipt,
): { amended: boolean; input: Uint8Array } {
  if (new TextDecoder().decode(record.subarray(0, 4)) !== "SVX1")
    return { amended: false, input: record };
  const input = new Uint8Array(selectorBytes + record.length);
  for (let i = 0; i < 32; i++)
    input[i] = Number.parseInt(receipt.tracker.slice(2 * i, 2 * i + 2), 16);
  new DataView(input.buffer).setUint32(32, receipt.revision);
  input.set(record, selectorBytes);
  return { amended: true, input };
}
