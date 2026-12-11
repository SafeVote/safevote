// A format tag selects a Lean reader. Only its complete pinned replay can
// produce an outcome. Each reader takes the same local receipt selector.
import { selectorBytes } from "../../clients/typescript/amended-receipt-response.ts";
import { digest, within } from "../../clients/typescript/admission-response.ts";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";
import type { SavedReceipt } from "./saved.ts";

export function receiptEvidence(
  record: Uint8Array,
  receipt: Pick<SavedReceipt, "tracker" | "revision">,
): Uint8Array {
  if (!digest(receipt.tracker) || !within(receipt.revision, 256) || receipt.revision === 0)
    throw Error("invalid-receipt-selector");
  if (record.byteLength > tallyLimit) throw Error("record-too-large");
  const input = new Uint8Array(selectorBytes + record.length);
  for (let i = 0; i < 32; i++)
    input[i] = Number.parseInt(receipt.tracker.slice(2 * i, 2 * i + 2), 16);
  new DataView(input.buffer).setUint32(32, receipt.revision);
  input.set(record, selectorBytes);
  return input;
}

export function receiptRequest(
  record: Uint8Array,
  receipt: SavedReceipt,
): { amended: boolean; input: Uint8Array } {
  return {
    amended: new TextDecoder().decode(record.subarray(0, 4)) === "SVX1",
    input: receiptEvidence(record, receipt),
  };
}
