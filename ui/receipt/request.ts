// A format tag selects a Lean reader. Only its complete pinned replay can
// produce an outcome. Each reader takes the same local receipt selector.
import { selectorBytes } from "../../clients/typescript/amended-receipt-response.ts";
import { digest, within } from "../../clients/typescript/admission-response.ts";
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";
import type { SavedReceipt } from "./saved.ts";

function magic(record: Uint8Array): number {
  return record.length < 4 ? 0 : new DataView(record.buffer, record.byteOffset, 4).getUint32(0);
}

export function isOpenRecord(record: Uint8Array): boolean {
  return magic(record) === 0x53565531; // SVU1
}

export function receiptEvidence(
  record: Uint8Array,
  receipt: Pick<SavedReceipt, "tracker" | "revision">,
): Uint8Array {
  return frameReceipt(record, receipt, tallyLimit);
}

function frameReceipt(
  record: Uint8Array,
  receipt: Pick<SavedReceipt, "tracker" | "revision">,
  limit: number,
): Uint8Array {
  if (!digest(receipt.tracker) || !within(receipt.revision, 256) || receipt.revision === 0)
    throw Error("invalid-receipt-selector");
  if (record.byteLength > limit) throw Error("record-too-large");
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
): { amended: boolean; open: boolean; input: Uint8Array } {
  const open = isOpenRecord(record);
  return {
    amended: magic(record) === 0x53565831, // SVX1
    open,
    input: frameReceipt(record, receipt, open ? openTallyLimit : tallyLimit),
  };
}
