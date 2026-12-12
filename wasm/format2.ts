import { receiptLookupResponse } from "../clients/typescript/receipt-lookup-response.ts";
import {
  amendedReceiptResponse,
  selectorBytes,
} from "../clients/typescript/amended-receipt-response.ts";
// Experimental, synchronous Format 2 checks. Supply authenticated module
// bytes and run in a dedicated worker for isolation and cancellation.
import {
  checkEntryInput,
  entryReplyLimit,
  parseEntryReply,
  type LogEntryResult,
} from "../clients/typescript/log-entry.ts";
import {
  dispositionResponse,
  dispositionShape,
} from "../clients/typescript/disposition-response.ts";
import { canvassResponse, canvassShape } from "../clients/typescript/canvass-response.ts";
import {
  MAX_OPENING_RESPONSE_BYTES,
  openingResponse,
  openingShape,
} from "../clients/typescript/opening-response.ts";
import { admissionResponse, admissionShape } from "../clients/typescript/admission-response.ts";
import { definitionResponse, definitionShape } from "../clients/typescript/definition-response.ts";
import {
  agreementReportResponse,
  MAX_AGREEMENT_REPORT_BYTES,
} from "../clients/typescript/agreement-report-response.ts";
import { MAX_REVIEW_BYTES, reviewResponse } from "../clients/typescript/review-response.ts";
import { agreementResponse } from "../clients/typescript/agreement-response.ts";
import {
  openTallyLimit,
  openTallyResponse,
  openTallyShape,
} from "../clients/typescript/open-tally-response.ts";
import {
  tallyLimit,
  amendedTallyShape,
  tallyResponse,
  tallyShape,
} from "../clients/typescript/tally-response.ts";
import {
  type AgreementKind,
  agreementInput,
  reviewInput,
  packetInput,
  continuityInput,
  continuityResponse,
  continuityReplyLimit,
  approvalInput,
  approvalResponse,
  approvalReplyLimit,
  observerInput,
  observerRecencyInput,
  observerRecencyResponse,
  observerReplyLimit,
  observerResponse,
  openReceiptInput,
  openReceiptResponse,
  pendingInput,
  pendingPairInput,
  pendingPairResponse,
  pendingResponse,
  bounded,
  checkOperation,
  proofInputs,
  checkpointInput,
  checkpointResult,
  receiptInput,
  receiptResult,
  recordedInput,
  extensionInput,
  extensionResult,
  requestedPosition,
  amendedPosition,
  recordedResult,
  savedTrackerCheck,
} from "./format2-input.ts";
import {
  MAX_PENDING_PAIR_RESPONSE_BYTES,
  MAX_PENDING_RESPONSE_BYTES,
} from "../clients/typescript/pending-response.ts";
import { instantiate } from "./reactor.ts";

export type Entry = "item" | "prefix" | "token" | "text" | "log-entry";
export type Check =
  | { ok: false; error: string }
  | { ok: true; consumed: number; leaf?: Uint8Array };
export type CheckpointTrust = {
  origin: Uint8Array;
  intake: Uint8Array;
  witnesses: readonly { name: Uint8Array; key: Uint8Array }[];
  threshold: number;
};
export type CheckpointResult =
  | { ok: false; error: string }
  | { ok: true; size: number; root: Uint8Array; cosigners: number[] };
export type ReceiptResult =
  | { ok: false; error: string }
  | (Extract<CheckpointResult, { ok: true }> & { index: number; leaf: Uint8Array });
export type RecordedResult =
  | { ok: false; error: string }
  | { ok: true; tracker: Uint8Array; root: Uint8Array; index: number };
export type ExtensionResult =
  | { ok: false; error: string }
  | {
      ok: true;
      earlierRoot: Uint8Array;
      earlierSize: number;
      laterRoot: Uint8Array;
      laterSize: number;
    };
export type MyRecordingResult =
  | RecordedResult
  | { ok: false; source: "host"; error: "host.tracker-mismatch" };
export type Format2 = {
  /** Compare the verified recording with a tracker saved independently at cast time. */
  verifyMyRecording(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
    savedTracker: Uint8Array,
  ): MyRecordingResult;
  /** Compare the current signed observer with locally stored trust. */
  observerContinuity: Format2["verifyTally"];
  /** Match the private selector in a fully recounted SVT1. */
  verifyReceiptLookup: Format2["verifyTally"];
  /** Replay a complete signed SVU1 before looking up a private receipt. */
  verifyOpenReceipt: Format2["verifyTally"];
  /** Look up the receipt selector in a fully recounted test SVX1. */
  verifyAmendedReceipt: Format2["verifyTally"];
  /** Verify an SVX1 tally with amended rules. Retain the original Lean reply bytes. */
  verifyAmendedTally(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Verify the SVC1 closes and selections. Return the original Lean report or refusal bytes. */
  verifyAmendedCanvass(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Sensitive input. Use a dedicated worker and close it after the check. */
  checkPending(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    input: Uint8Array,
  ): Uint8Array;
  /** Compare two witnessed views of one private saved submission. */
  checkPendingPair(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    input: Uint8Array,
  ): Uint8Array;
  /** Check a fingerprint-prefixed office approval with both election pins. */
  verifyObserverApproval(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    input: Uint8Array,
  ): Uint8Array;
  /** Authenticate an SVJ1 history under the supplied observer code. Test mode only. */
  verifyObserverHistory(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    input: Uint8Array,
  ): Uint8Array;
  /** Authenticate an observer history and assess its signed time against the supplied window. */
  assessObserverHistory(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    input: Uint8Array,
  ): Uint8Array;
  /** Verify SVO1 witnessed opening evidence. The report can describe a partial quorum. */
  verifyOpening(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Verify SVA1 pre-close admissions. The original Lean bytes do not represent a tally. */
  verifyAdmissions(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Verify an SVD1 history and return the owned Lean report or refusal bytes. */
  verifyDefinition(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Check the final header and its ballot evidence under the amended definition. */
  verifyAmendedBallot(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): RecordedResult;
  /** Test-only SVT1 replay with per-ballot dispositions. Live requests are refused by Lean. */
  verifyDisposition(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Verify SVT1 public evidence. Returns the original Lean report or refusal bytes. */
  verifyTally(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): Uint8Array;
  /** Check combined SVU1 evidence in test mode and return the original Lean report or refusal. */
  verifyOpenTally: Format2["verifyTally"];
  /** Check both SVT1 views under the same independent pins. Return the original Lean reply. */
  verifyAgreement(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    left: Uint8Array,
    right: Uint8Array,
  ): Uint8Array;
  /** Check both SVX1 views under the same independent pins. Return the original Lean reply. */
  verifyAmendedAgreement(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    left: Uint8Array,
    right: Uint8Array,
  ): Uint8Array;
  /** Recount both SVT1 packets and return both sets of signed checkpoint details.
   * The timestamps alone do not establish freshness. */
  verifyAgreementReport: Format2["verifyAgreement"];
  /** The same report for a pair of amended SVX1 records. */
  verifyAmendedAgreementReport: Format2["verifyAgreement"];
  /** Compare two histories under the reviewer's own clock and optional source policy.
   * A valid response can report that the review policy was not satisfied. */
  verifyReview(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    policy: Uint8Array,
    left: Uint8Array,
    right: Uint8Array,
  ): Uint8Array;
  verifyRecorded(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    evidence: Uint8Array,
  ): RecordedResult;
  /** Replay both signed views and check exact prefix consistency. Equal views are allowed. */
  verifyExtension(
    mode: "test" | "live",
    definitionPin: Uint8Array,
    electionCode: Uint8Array,
    earlier: Uint8Array,
    later: Uint8Array,
  ): ExtensionResult;
  verifyReceipt(
    trust: CheckpointTrust,
    entry: Uint8Array,
    index: number,
    proof: readonly Uint8Array[],
    note: Uint8Array,
  ): ReceiptResult;
  verifyCheckpoint(trust: CheckpointTrust, note: Uint8Array): CheckpointResult;
  decodeLogEntry(input: Uint8Array): LogEntryResult;
  check(
    this: void,
    entry: Entry,
    limits: { depth: number; size: number },
    input: Uint8Array,
  ): Check;
  verifyInclusion(
    index: number,
    size: number,
    leaf: Uint8Array,
    path: readonly Uint8Array[],
    root: Uint8Array,
  ): boolean;
  verifyConsistency(
    oldSize: number,
    newSize: number,
    oldRoot: Uint8Array,
    newRoot: Uint8Array,
    path: readonly Uint8Array[],
  ): boolean;
};

type Reactor = {
  memory: WebAssembly.Memory;
  _initialize(this: void): void;
  start(this: void): number;
  malloc(this: void, length: number): number;
  free(this: void, address: number): void;
  decode_log_entry(this: void, address: number, length: number): number;
  check_cbor(
    this: void,
    op: number,
    depth: number,
    limit: number,
    address: number,
    length: number,
  ): number;
  verify_review(this: void, mode: number, address: number, length: number): number;
  verify_agreement(this: void, mode: number, address: number, length: number): number;
  verify_amended_agreement(this: void, mode: number, address: number, length: number): number;
  verify_agreement_report(this: void, mode: number, address: number, length: number): number;
  verify_amended_agreement_report(
    this: void,
    mode: number,
    address: number,
    length: number,
  ): number;
  verify_disposition(this: void, mode: number, address: number, length: number): number;
  verify_tally(this: void, mode: number, address: number, length: number): number;
  verify_open_tally(this: void, mode: number, address: number, length: number): number;
  verify_definition(this: void, mode: number, address: number, length: number): number;
  check_pending(this: void, mode: number, address: number, length: number): number;
  check_pending_pair(this: void, mode: number, address: number, length: number): number;
  assess_observer_history(this: void, mode: number, address: number, length: number): number;
  observer_continuity(this: void, mode: number, address: number, length: number): number;
  verify_observer_approval(this: void, mode: number, address: number, length: number): number;
  verify_observer_history(this: void, mode: number, address: number, length: number): number;
  verify_opening(this: void, mode: number, address: number, length: number): number;
  verify_admissions(this: void, mode: number, address: number, length: number): number;
  verify_amended_canvass(this: void, mode: number, address: number, length: number): number;
  verify_open_receipt(this: void, mode: number, address: number, length: number): number;
  verify_receipt_lookup(this: void, mode: number, address: number, length: number): number;
  verify_amended_receipt(this: void, mode: number, address: number, length: number): number;
  verify_amended_tally(this: void, mode: number, address: number, length: number): number;
  verify_amended_ballot(this: void, mode: number, address: number, length: number): number;
  verify_extension(this: void, mode: number, address: number, length: number): number;
  verify_recorded(this: void, mode: number, address: number, length: number): number;
  verify_receipt(
    this: void,
    count: number,
    threshold: number,
    index: bigint,
    entryLength: number,
    steps: number,
    address: number,
    length: number,
  ): number;
  verify_checkpoint(
    this: void,
    count: number,
    threshold: number,
    address: number,
    length: number,
  ): number;
  verify_proof(
    this: void,
    op: number,
    a: bigint,
    b: bigint,
    address: number,
    length: number,
  ): number;
};

function isReactor(e: WebAssembly.Exports): e is WebAssembly.Exports & Reactor {
  const functions = [
    "_initialize",
    "start",
    "malloc",
    "free",
    "decode_log_entry",
    "check_cbor",
    "verify_proof",
    "verify_checkpoint",
    "verify_receipt",
    "verify_recorded",
    "verify_extension",
    "verify_review",
    "verify_agreement",
    "verify_amended_agreement",
    "verify_agreement_report",
    "verify_amended_agreement_report",
    "verify_disposition",
    "verify_tally",
    "verify_open_tally",
    "verify_definition",
    "check_pending",
    "check_pending_pair",
    "observer_continuity",
    "verify_observer_approval",
    "verify_observer_history",
    "assess_observer_history",
    "verify_opening",
    "verify_admissions",
    "verify_amended_canvass",
    "verify_receipt_lookup",
    "verify_open_receipt",
    "verify_amended_receipt",
    "verify_amended_tally",
    "verify_amended_ballot",
  ];
  return (
    e["memory"] instanceof WebAssembly.Memory &&
    Object.keys(e).length === functions.length + 1 &&
    functions.every((name) => typeof e[name] === "function")
  );
}

function digest(hex: string): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
function parseCheckpoint(reply: string, count: number, threshold: number): CheckpointResult {
  const refusal = /^refuse ([a-z][a-z0-9.-]{0,127})$/.exec(reply);
  if (refusal?.[1]) return { ok: false, error: refusal[1] };
  const match =
    /^accept (0|[1-9][0-9]*) ([0-9a-f]{64}) ((?:0|[1-9][0-9]*)(?:,(?:0|[1-9][0-9]*))*)$/.exec(
      reply,
    );
  if (!match?.[2] || !match[3]) throw Error("wasm-reply");
  return checkpointResult(
    Number(match[1]),
    digest(match[2]),
    match[3].split(",").map(Number),
    count,
    threshold,
  );
}

function parseReply(entry: Entry, size: number, reply: string): Check {
  const refusal = /^refuse ([a-z][a-z0-9.-]*)$/.exec(reply);
  if (refusal?.[1]) return { ok: false, error: refusal[1] };
  const answer = /^accept ([1-9][0-9]*)(?: ([0-9a-f]{64}))?$/.exec(reply);
  const consumed = Number(answer?.[1]);
  const hex = answer?.[2];
  if (
    !bounded(consumed, size) ||
    (entry !== "prefix" && consumed !== size) ||
    (entry === "log-entry") !== (hex !== undefined)
  )
    throw Error("wasm-reply");
  if (hex === undefined) return { ok: true, consumed };
  return { ok: true, consumed, leaf: digest(hex) };
}

function checkpointBytes(
  trust: CheckpointTrust,
  note: Uint8Array,
  prefix: readonly Uint8Array[] = [],
): Uint8Array {
  const fields = [trust.origin, trust.intake, ...trust.witnesses.flatMap((w) => [w.name, w.key])];
  const bytes = new Uint8Array(
    fields.reduce(
      (n, f) => n + 2 + f.length,
      note.length + prefix.reduce((n, f) => n + f.length, 0),
    ),
  );
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const part of prefix) {
    bytes.set(part, offset);
    offset += part.length;
  }
  for (const field of fields) {
    view.setUint16(offset, field.length, false);
    bytes.set(field, offset + 2);
    offset += field.length + 2;
  }
  bytes.set(note, offset);
  return bytes;
}

/** Supply checkpoint trust independently of the note. Merkle proof methods
 * alone cannot authenticate a supplied root. */
export async function createFormat2(binary: Uint8Array<ArrayBuffer>): Promise<Format2> {
  const reactor = await instantiate(binary);
  if (!isReactor(reactor)) throw Error("wasm-abi");
  const {
    memory,
    _initialize,
    start,
    malloc,
    free,
    decode_log_entry,
    check_cbor,
    verify_proof,
    verify_checkpoint,
    verify_receipt,
    verify_recorded,
    verify_extension,
    verify_review,
    verify_agreement,
    verify_amended_agreement,
    verify_agreement_report,
    verify_amended_agreement_report,
    verify_disposition,
    verify_tally,
    verify_open_tally,
    verify_definition,
    check_pending,
    check_pending_pair,
    observer_continuity,
    verify_observer_approval,
    verify_observer_history,
    assess_observer_history,
    verify_opening,
    verify_admissions,
    verify_amended_canvass,
    verify_receipt_lookup,
    verify_open_receipt,
    verify_amended_receipt,
    verify_amended_tally,
    verify_amended_ballot,
  } = reactor;
  _initialize();
  if (start() !== 1) throw Error("wasm-init");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  function replyView(result: number, bound: number): Uint8Array {
    const view = new Uint8Array(memory.buffer).subarray(result, result + bound);
    const end = view.indexOf(0);
    if (result <= 0 || end < 0) throw Error("wasm-reply");
    return view.subarray(0, end);
  }
  function read(result: number, bound: number): string {
    return decoder.decode(replyView(result, bound));
  }
  let usable = true;
  function withInput<T>(bytes: Uint8Array, run: (address: number, length: number) => T): T {
    if (!usable) throw Error("wasm-unavailable");
    usable = false;
    const length = bytes.byteLength;
    const address = malloc(Math.max(length, 1));
    if (!address) throw Error("wasm-allocation");
    // A trap can leave the runtime inconsistent. Never re-enter a failed instance.
    new Uint8Array(memory.buffer, address, length).set(bytes);
    const result = run(address, length);
    free(address);
    usable = true;
    return result;
  }
  function checkPrivate(
    mode: "test" | "live",
    bytes: Uint8Array,
    verify: Reactor["check_pending"],
    limit: number,
    validate: (reply: Uint8Array) => Uint8Array,
  ): Uint8Array {
    try {
      return withInput(bytes, (address, length) => {
        try {
          const ptr = verify(mode === "test" ? 0 : 1, address, length);
          return validate(replyView(ptr, limit + 1));
        } finally {
          new Uint8Array(memory.buffer, address, length).fill(0);
        }
      });
    } finally {
      bytes.fill(0);
    }
  }
  function verifyProof(
    op: number,
    a: number,
    b: number,
    first: Uint8Array,
    second: Uint8Array,
    path: readonly Uint8Array[],
  ): boolean {
    const hashes = proofInputs(a, b, first, second, path);
    if (!hashes) return false;
    const bytes = new Uint8Array(hashes.length * 32);
    hashes.forEach((hash, i) => bytes.set(hash, i * 32));
    return withInput(bytes, (address, length) => {
      const result = verify_proof(op, BigInt(a), BigInt(b), address, length);
      if (result !== 0 && result !== 1) throw Error("wasm-reply");
      return result === 1;
    });
  }
  function checkRecording(
    mode: "test" | "live",
    bytes: Uint8Array,
    verify: Reactor["verify_recorded"],
    expected: number,
  ): RecordedResult {
    return withInput(bytes, (address, length) => {
      const reply = read(verify(mode === "test" ? 0 : 1, address, length), 256);
      const refusal = /^refuse ([a-z][a-z0-9.-]{0,127})$/.exec(reply);
      if (refusal?.[1]) return { ok: false, error: refusal[1] };
      const match = /^recorded ([0-9a-f]{64}) ([0-9a-f]{64}) (0|[1-9][0-9]{0,15})$/.exec(reply);
      if (!match?.[1] || !match[2]) throw Error("wasm-reply");
      return recordedResult(digest(match[1]), digest(match[2]), Number(match[3]), expected);
    });
  }
  const agreement =
    (kind: AgreementKind): Format2["verifyAgreement"] =>
    (mode, definitionPin, electionCode, left, right) => {
      const { bytes, leftSize, rightSize } = agreementInput(
        kind,
        mode,
        definitionPin,
        electionCode,
        left,
        right,
      );
      return withInput(bytes, (address, length) => {
        const verify = {
          agreement: verify_agreement,
          "amended-agreement": verify_amended_agreement,
          "agreement-report": verify_agreement_report,
          "amended-agreement-report": verify_amended_agreement_report,
        }[kind];
        const result = verify(mode === "test" ? 0 : 1, address, length);
        if (kind === "agreement-report" || kind === "amended-agreement-report")
          return agreementReportResponse(
            replyView(result, MAX_AGREEMENT_REPORT_BYTES + 1).slice(),
            leftSize,
            rightSize,
          );
        return agreementResponse(replyView(result, 256).slice(), leftSize, rightSize);
      });
    };
  const verifyRecorded: Format2["verifyRecorded"] = (
    mode,
    definitionPin,
    electionCode,
    evidence,
  ) => {
    const bytes = recordedInput(mode, definitionPin, electionCode, evidence);
    return checkRecording(mode, bytes, verify_recorded, requestedPosition(bytes));
  };
  return {
    decodeLogEntry(input) {
      checkEntryInput(input);
      return withInput(input, (address, length) =>
        parseEntryReply(replyView(decode_log_entry(address, length), entryReplyLimit + 1), length),
      );
    },
    check(entry, { depth, size }, input) {
      const op = checkOperation(entry, depth, size, input);
      return withInput(input, (address, length) => {
        const result = check_cbor(op, depth, size, address, length);
        return parseReply(entry, length, read(result, 256));
      });
    },
    verifyCheckpoint(policy, signed) {
      const { trust, note } = checkpointInput(policy, signed);
      const bytes = checkpointBytes(trust, note);
      const count = trust.witnesses.length;
      return withInput(bytes, (address, length) => {
        const result = verify_checkpoint(count, trust.threshold, address, length);
        return parseCheckpoint(read(result, 1200), count, trust.threshold);
      });
    },
    verifyRecorded,
    verifyReceiptLookup(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(
        mode,
        definitionPin,
        electionCode,
        evidence,
        tallyLimit + selectorBytes,
      );
      const { size } = tallyShape(bytes.subarray(64 + selectorBytes));
      return withInput(bytes, (address, length) => {
        const result = verify_receipt_lookup(mode === "test" ? 0 : 1, address, length);
        return receiptLookupResponse(replyView(result, tallyLimit + 1).slice(), size);
      });
    },
    verifyOpenReceipt(mode, definitionPin, electionCode, evidence) {
      const { bytes, shape } = openReceiptInput(mode, definitionPin, electionCode, evidence);
      return checkPrivate(mode, bytes, verify_open_receipt, tallyLimit, (reply) =>
        openReceiptResponse(reply, shape),
      );
    },
    verifyAmendedReceipt(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(
        mode,
        definitionPin,
        electionCode,
        evidence,
        tallyLimit + selectorBytes,
      );
      const { size } = amendedTallyShape(bytes.subarray(64 + selectorBytes));
      return withInput(bytes, (address, length) => {
        const result = verify_amended_receipt(mode === "test" ? 0 : 1, address, length);
        return amendedReceiptResponse(replyView(result, tallyLimit + 1).slice(), size);
      });
    },
    verifyAmendedTally(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = amendedTallyShape(bytes.subarray(64));
      return withInput(bytes, (address, length) => {
        const result = verify_amended_tally(mode === "test" ? 0 : 1, address, length);
        return tallyResponse(replyView(result, tallyLimit + 1).slice(), shape);
      });
    },
    verifyAmendedCanvass(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = canvassShape(bytes.subarray(64));
      return withInput(bytes, (address, length) => {
        const result = verify_amended_canvass(mode === "test" ? 0 : 1, address, length);
        return canvassResponse(replyView(result, tallyLimit + 1).slice(), shape);
      });
    },
    checkPending(mode, definitionPin, electionCode, input) {
      const { bytes, shape } = pendingInput(mode, definitionPin, electionCode, input);
      return checkPrivate(mode, bytes, check_pending, MAX_PENDING_RESPONSE_BYTES, (reply) =>
        pendingResponse(reply, shape),
      );
    },
    checkPendingPair(mode, definitionPin, electionCode, input) {
      const { bytes, shape } = pendingPairInput(mode, definitionPin, electionCode, input);
      return checkPrivate(
        mode,
        bytes,
        check_pending_pair,
        MAX_PENDING_PAIR_RESPONSE_BYTES,
        (reply) => pendingPairResponse(reply, shape),
      );
    },
    observerContinuity(mode, definitionPin, electionCode, input) {
      const { bytes, shape } = continuityInput(mode, definitionPin, electionCode, input);
      return withInput(bytes, (address, length) => {
        const result = observer_continuity(mode === "test" ? 0 : 1, address, length);
        return continuityResponse(replyView(result, continuityReplyLimit + 1), shape);
      });
    },
    verifyObserverApproval(mode, definitionPin, electionCode, input) {
      const { bytes, shape } = approvalInput(mode, definitionPin, electionCode, input);
      return withInput(bytes, (address, length) => {
        const result = verify_observer_approval(mode === "test" ? 0 : 1, address, length);
        return approvalResponse(replyView(result, approvalReplyLimit + 1), shape);
      });
    },
    verifyObserverHistory(mode, definitionPin, electionCode, input) {
      const { bytes, shape } = observerInput(mode, definitionPin, electionCode, input);
      return withInput(bytes, (address, length) => {
        const result = verify_observer_history(mode === "test" ? 0 : 1, address, length);
        return observerResponse(replyView(result, observerReplyLimit + 1), shape);
      });
    },
    assessObserverHistory(mode, definitionPin, electionCode, input) {
      const { bytes, shape } = observerRecencyInput(mode, definitionPin, electionCode, input);
      return withInput(bytes, (address, length) => {
        const result = assess_observer_history(mode === "test" ? 0 : 1, address, length);
        return observerRecencyResponse(replyView(result, observerReplyLimit + 1), shape);
      });
    },
    verifyOpening(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = openingShape(bytes.subarray(64));
      return withInput(bytes, (address, length) => {
        const result = verify_opening(mode === "test" ? 0 : 1, address, length);
        return openingResponse(replyView(result, MAX_OPENING_RESPONSE_BYTES + 1).slice(), shape);
      });
    },
    verifyAdmissions(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = admissionShape(bytes.subarray(64));
      return withInput(bytes, (address, length) => {
        const result = verify_admissions(mode === "test" ? 0 : 1, address, length);
        return admissionResponse(replyView(result, tallyLimit + 1).slice(), shape);
      });
    },
    verifyDefinition(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const { entryCount, amendmentCount } = definitionShape(bytes.subarray(64));
      return withInput(bytes, (address, length) => {
        const result = verify_definition(mode === "test" ? 0 : 1, address, length);
        return definitionResponse(
          replyView(result, tallyLimit + 1).slice(),
          entryCount,
          amendmentCount,
        );
      });
    },
    verifyAmendedBallot(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      return checkRecording(mode, bytes, verify_amended_ballot, amendedPosition(bytes));
    },
    verifyDisposition(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      return withInput(bytes, (address, length) => {
        const result = verify_disposition(mode === "test" ? 0 : 1, address, length);
        return dispositionResponse(
          replyView(result, tallyLimit + 1).slice(),
          dispositionShape(bytes.subarray(64)),
        );
      });
    },
    verifyTally(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      return withInput(bytes, (address, length) => {
        const result = verify_tally(mode === "test" ? 0 : 1, address, length);
        return tallyResponse(
          replyView(result, tallyLimit + 1).slice(),
          tallyShape(bytes.subarray(64)),
        );
      });
    },
    verifyOpenTally(mode, definitionPin, electionCode, evidence) {
      const bytes = packetInput(mode, definitionPin, electionCode, evidence, openTallyLimit);
      const shape = openTallyShape(bytes.subarray(64));
      return withInput(bytes, (address, length) => {
        const result = verify_open_tally(mode === "test" ? 0 : 1, address, length);
        return openTallyResponse(replyView(result, tallyLimit + 1).slice(), shape, mode);
      });
    },
    verifyReview(mode, definitionPin, electionCode, policy, left, right) {
      const { bytes, shape } = reviewInput(mode, definitionPin, electionCode, policy, left, right);
      return withInput(bytes, (address, length) => {
        const result = verify_review(mode === "test" ? 0 : 1, address, length);
        return reviewResponse(replyView(result, MAX_REVIEW_BYTES + 1).slice(), shape);
      });
    },
    verifyAgreement: agreement("agreement"),
    verifyAmendedAgreement: agreement("amended-agreement"),
    verifyAgreementReport: agreement("agreement-report"),
    verifyAmendedAgreementReport: agreement("amended-agreement-report"),
    verifyExtension(mode, definitionPin, electionCode, earlier, later) {
      const { bytes, first, second } = extensionInput(
        mode,
        definitionPin,
        electionCode,
        earlier,
        later,
      );
      return withInput(bytes, (address, length) => {
        const reply = read(verify_extension(mode === "test" ? 0 : 1, address, length), 256);
        const refusal = /^refuse ([a-z][a-z0-9.-]{0,127})$/.exec(reply);
        if (refusal?.[1]) return { ok: false, error: refusal[1] };
        const match =
          /^consistent ([0-9a-f]{64}) ([1-9][0-9]{0,3}) ([0-9a-f]{64}) ([1-9][0-9]{0,3})$/.exec(
            reply,
          );
        if (!match?.[1] || !match[3]) throw Error("wasm-reply");
        return extensionResult(
          {
            ok: true,
            earlierRoot: digest(match[1]),
            earlierSize: Number(match[2]),
            laterRoot: digest(match[3]),
            laterSize: Number(match[4]),
          },
          first,
          second,
        );
      });
    },
    verifyMyRecording(mode, definitionPin, electionCode, evidence, savedTracker) {
      const compare = savedTrackerCheck(savedTracker);
      return compare(verifyRecorded(mode, definitionPin, electionCode, evidence));
    },
    verifyReceipt(policy, raw, index, path, signed) {
      const { trust, note, entry, proof } = receiptInput(policy, raw, index, path, signed);
      const bytes = checkpointBytes(trust, note, [entry, ...proof]);
      const count = trust.witnesses.length;
      return withInput(bytes, (address, length) => {
        const result = verify_receipt(
          count,
          trust.threshold,
          BigInt(index),
          entry.length,
          proof.length,
          address,
          length,
        );
        const reply = read(result, 1280);
        const match = /^receipt (0|[1-9][0-9]*) ([0-9a-f]{64}) (accept .+)$/.exec(reply);
        const checkpoint = parseCheckpoint(match?.[3] ?? reply, count, trust.threshold);
        return receiptResult(
          checkpoint,
          index,
          Number(match?.[1]),
          match?.[2] ? digest(match[2]) : undefined,
        );
      });
    },
    verifyInclusion: (index, size, leaf, path, root) =>
      verifyProof(0, index, size, leaf, root, path),
    verifyConsistency: (m, n, first, second, path) => verifyProof(1, m, n, first, second, path),
  };
}
