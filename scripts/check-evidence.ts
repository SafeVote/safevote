#!/usr/bin/env node
// Private, offline incident triage. Emit no filenames, ballot rows, signatures,
// positions, timestamps, trackers, voting keys or plaintext totals.
import { fileURLToPath } from "node:url";
import { auditRecord, readReceipt, validatePin } from "../remote/evidence.ts";
import type { ReceiptOutcome } from "../remote/recount.ts";

type Invalid =
  | "invalid-pin"
  | "invalid-receipt"
  | "input-unavailable"
  | "input-changed"
  | "verifier-unavailable"
  | "incomplete-record"
  | "invalid-record";
export type Verified = {
  state: "verified";
  receipt: ReceiptOutcome;
  sha256: string;
  close: string;
};
export type Rejected = { state: Invalid; reason?: string };
export type Check = Verified | Rejected;
export type Finding =
  | Invalid
  | ReceiptOutcome
  | "conflicting-witnessed-closes"
  | "invalid-arguments";
export type EvidenceReport = {
  finding: Finding;
  electionPin?: string;
  records?: Check[];
  privateReceiptSha256?: string;
};

function classify(error: unknown): Rejected {
  const reason = error instanceof Error ? error.message : "";
  switch (reason) {
    case "input-unavailable":
    case "input-changed":
    case "invalid-pin":
    case "invalid-receipt":
    case "verifier-unavailable":
      return { state: reason };
    case "empty-record":
    case "truncated-record":
    case "incomplete-roll":
    case "wrong-record-stage":
      return { state: "incomplete-record", reason };
    case "invalid-record-receipt":
    case "pin-mismatch":
    case "invalid-quorum":
    case "wrong-total":
    case "invalid-share-proof":
    case "invalid-order":
    case "invalid-voter-signature":
      return { state: "invalid-record", reason };
    default:
      return { state: "invalid-record" };
  }
}
function verdict(records: Check[]): Finding {
  const valid = records.filter((r): r is Verified => r.state === "verified");
  const [first, second] = valid;
  // A pair of differently salted signatures or proofs can change the bytes for
  // a single valid close. Only two verified terminal commitments establish a fork.
  if (first && second && first.close !== second.close) return "conflicting-witnessed-closes";
  const disputed = valid.find(
    (r) => r.receipt === "outside-close" || r.receipt === "slot-conflict",
  );
  if (disputed) return disputed.receipt;
  const rejected = records.find((r): r is Rejected => r.state !== "verified");
  if (rejected) return rejected.state;
  // The caller supplies at least one record, and every record here is verified.
  return first ? first.receipt : "invalid-arguments";
}

export async function checkEvidence(
  pin: string,
  receiptFile: string,
  files: string[],
  privateHash = false,
): Promise<EvidenceReport> {
  if (files.length < 1 || files.length > 2) return { finding: "invalid-arguments" };
  try {
    validatePin(pin);
    const { ticket, sha256: receiptHash } = await readReceipt(receiptFile);
    // A parsed JSON null must never reach an optional argument as a request
    // to verify the archive without checking the voter's receipt.
    if (!Array.isArray(ticket)) return { finding: "invalid-receipt" };
    const records: Check[] = [];
    for (const file of files) {
      try {
        // One verifier process at a time, in argument order.
        const { sha256, result } = await auditRecord(pin, file, ticket);
        records.push({ state: "verified", sha256, close: result.close, receipt: result.receipt });
      } catch (error) {
        records.push(classify(error));
      }
    }
    return {
      finding: verdict(records),
      electionPin: pin,
      records,
      ...(privateHash && records.some((r) => r.state === "verified")
        ? { privateReceiptSha256: receiptHash }
        : {}),
    };
  } catch (error) {
    return { finding: classify(error).state };
  }
}

function exitCode(finding: Finding): 0 | 1 | 2 {
  if (finding === "counted" || finding === "superseded") return 0;
  const disputed =
    finding === "outside-close" ||
    finding === "slot-conflict" ||
    finding === "conflicting-witnessed-closes";
  return disputed ? 2 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      "node scripts/check-evidence.ts [--private-receipt-hash] PIN RECEIPT.json RECORD.ndjson [SECOND.ndjson]\nBuild the Format 1 verifier with make reference-cli. Use an independently authenticated pin. Keep any receipt hash private. See docs/disputes.md.",
    );
  } else {
    const privateHash = args[0] === "--private-receipt-hash";
    if (privateHash) args.shift();
    const [pin = "", receipt = "", ...files] = args;
    const report = await checkEvidence(pin, receipt, files, privateHash);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = exitCode(report.finding);
  }
}
