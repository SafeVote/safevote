import { admissionReceiptResponse, openReceiptSize, receiptLookupResponse } from "./receipt-lookup-response.ts";
import { continuityInputLimit, continuityReplyLimit, continuityResponse, continuityShape } from "./observer-continuity.ts";
import { amendedReceiptResponse, selectorBytes } from "./amended-receipt-response.ts";
import {
  observerCodeBytes, observerLimit, observerReplyLimit, observerShape, observerResponse,
  observerRecencyLimit, observerRecencyShape, observerRecencyResponse,
  approvalFileLimit, approvalReplyLimit, approvalShape, approvalResponse,
} from "./observer-input.ts";
import { execFile } from "node:child_process";
import {
  MAX_PENDING_BYTES, MAX_PENDING_RESPONSE_BYTES, pendingResponse, pendingShape,
  MAX_PENDING_PAIR_BYTES, MAX_PENDING_PAIR_RESPONSE_BYTES, pendingPairResponse, pendingPairShape,
} from "./pending-response.ts";
import { MAX_REVIEW_BYTES, reviewResponse, reviewShape, sourceOverhead } from "./review-response.ts";
import { agreementReportResponse, MAX_AGREEMENT_REPORT_BYTES } from "./agreement-report-response.ts";
import { agreementResponse } from "./agreement-response.ts";
import { canvassResponse, canvassShape } from "./canvass-response.ts";
import { dispositionResponse, dispositionShape } from "./disposition-response.ts";
import { MAX_OPENING_RESPONSE_BYTES, openingResponse, openingShape } from "./opening-response.ts";
import { admissionResponse, admissionShape } from "./admission-response.ts";
import { definitionResponse, definitionShape } from "./definition-response.ts";
import { amendedTallyShape, tallyLimit, tallyResponse, tallyShape } from "./tally-response.ts";
import { checkEntryInput, entryReplyLimit, parseEntryReply, type LogEntryResult } from "./log-entry.ts";
import { openTallyLimit, openTallyResponse, openTallyShape } from "./open-tally-response.ts";
import { runPublicVerifier } from "./public-input.ts";

/** Decode one compact tile entry. This operation checks structure only. */
export function decodeLogEntry(executable: string, input: Uint8Array): LogEntryResult {
  checkEntryInput(input);
  const result = runPublicVerifier(executable, ["decode-log-entry"], input, entryReplyLimit + 1);
  if (result.error) throw result.error;
  if (result.stderr.length || result.stdout.at(-1) !== 10) throw Error("invalid-log-entry-response");
  return parseEntryReply(result.stdout.subarray(0, -1), input.byteLength, result.status);
}

/** Verify public recording evidence with independently supplied mode and pins.
 * Returns UTF-8 `recorded <tracker> <root> <index>` or `refuse <code>` without
 * a newline. Transport failures throw. Recording does not establish counting. */
export function verifyRecorded(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > maxEvidence)
    throw RangeError("invalid recorded-ballot input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-recorded", evidence);
}

/** Replay both recordings. Equal logs are consistent. No freshness claim. */
export function verifyExtension(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  earlier: Uint8Array,
  later: Uint8Array,
): Uint8Array {
  for (const view of [earlier, later]) {
    if (!(view instanceof Uint8Array) || !view.byteLength || view.byteLength > maxEvidence)
      throw RangeError("invalid recording view");
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(earlier.byteLength);
  return checkViews(
    executable,
    mode,
    definitionPin,
    electionCode,
    "verify-extension",
    Buffer.concat([length, earlier, later]),
  );
}

/** Replay one public SVT1 packet. The caller authenticates both pins. */
export function verifyTally(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid tally input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-tally", evidence);
}

/** Verify the opened contests in one signed SVU1 against independently supplied
 * election pins. Returns the exact Lean report or refusal bytes. */
export function verifyOpenTally(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > openTallyLimit)
    throw RangeError("invalid open-tally input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-open-tally", evidence);
}

/** Replay test SVT1 evidence and report each ballot in log order.
 * Returns exact JSON bytes or `refuse <code>`. Live mode is refused. */
export function verifyDisposition(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid disposition input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-disposition", evidence);
}

/** Replay the ordinary final record for a tracker and revision supplied privately. */
export async function verifyReceiptLookup(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "verify-receipt-lookup",
    tallyLimit + selectorBytes, tallyLimit, (_mode, bytes) => tallyShape(bytes.subarray(selectorBytes)).size,
    (value, size, status) => receiptLookupResponse(value, size ?? -1, status));
}
/** Check a saved receipt against a combined SVU1 final record on the local device. */
export async function verifyOpenReceipt(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "verify-open-receipt",
    openTallyLimit + selectorBytes, tallyLimit, (m, bytes) => m === "test" ? openReceiptSize(bytes) : -1,
    (value, size, status) => receiptLookupResponse(value, size ?? -1, status));
}
/** Replay the admission history for a tracker and revision supplied privately. */
export async function verifyAdmissionReceipt(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "verify-admission-receipt",
    tallyLimit + selectorBytes, tallyLimit, (_mode, bytes) => admissionShape(bytes.subarray(selectorBytes)).size,
    (value, size, status) => admissionReceiptResponse(value, size ?? -1, status));
}
/** Replay the amended final record for a tracker and revision supplied privately. */
export async function verifyAmendedReceipt(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "verify-amended-receipt",
    tallyLimit + selectorBytes, tallyLimit, (_mode, bytes) => amendedTallyShape(bytes.subarray(selectorBytes)).size,
    (value, size, status) => amendedReceiptResponse(value, size ?? -1, status));
}

/** Replay one public SVX1 packet. The caller authenticates both pins. */
export function verifyAmendedTally(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid tally input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-amended-tally", evidence);
}

/** Compare complete witnessed elections from two public sources. */
export function verifyAgreement(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, left: Uint8Array, right: Uint8Array,
): Uint8Array {
  return compareTallies("verify-agreement", executable, mode, definitionPin, electionCode, left, right);
}

/** Check two SVX1 histories, including their rule changes and both signed closes. */
export function verifyAmendedAgreement(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, left: Uint8Array, right: Uint8Array,
): Uint8Array {
  return compareTallies("verify-amended-agreement", executable, mode, definitionPin, electionCode, left, right);
}

/** Compare two SVT1 records and return both sets of signed times. */
export function verifyAgreementReport(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, left: Uint8Array, right: Uint8Array,
): Uint8Array {
  return compareTallies("verify-agreement-report", executable, mode, definitionPin, electionCode, left, right);
}

/** Compare two SVX1 records and return both sets of signed times. */
export function verifyAmendedAgreementReport(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, left: Uint8Array, right: Uint8Array,
): Uint8Array {
  return compareTallies("verify-amended-agreement-report", executable, mode, definitionPin, electionCode, left, right);
}

/** Apply an independently chosen SVR1 policy to two public records. */
export function verifyReview(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, policy: Uint8Array, left: Uint8Array, right: Uint8Array,
): Uint8Array {
  if ((mode !== "test" && mode !== "live") ||
      !(definitionPin instanceof Uint8Array) || definitionPin.byteLength !== 32 ||
      !(electionCode instanceof Uint8Array) || electionCode.byteLength !== 32 ||
      !(policy instanceof Uint8Array) || (policy.byteLength !== 29 && policy.byteLength !== 4191))
    throw RangeError("invalid review policy or pins");
  const max = tallyLimit + (policy.byteLength === 4191 ? sourceOverhead : 0);
  for (const packet of [left, right]) {
    if (!(packet instanceof Uint8Array) || !packet.byteLength || packet.byteLength > max)
      throw RangeError("invalid review input");
  }
  const trusted = Buffer.from(policy);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(left.byteLength);
  const input = Buffer.concat([length, left, right]);
  const split = 4 + length.readUInt32BE();
  const shape = reviewShape(trusted, input.subarray(4, split), input.subarray(split));
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
  const result = runPublicVerifier(executable,
    ["verify-review", mode, hex(definitionPin), hex(electionCode), hex(trusted)],
    input, MAX_REVIEW_BYTES + 1);
  if (result.error) throw result.error;
  if (result.stdout.at(-1) !== 10) throw Error("incomplete review response");
  return reviewResponse(result.stdout.subarray(0, -1), shape, result.status);
}

type Comparison = "verify-agreement" | "verify-amended-agreement"
  | "verify-agreement-report" | "verify-amended-agreement-report";

function compareTallies(
  command: Comparison,
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, left: Uint8Array, right: Uint8Array,
): Uint8Array {
  for (const packet of [left, right]) {
    if (!(packet instanceof Uint8Array) || !packet.byteLength || packet.byteLength > tallyLimit)
      throw RangeError("invalid agreement input");
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(left.byteLength);
  return checkViews(executable, mode, definitionPin, electionCode, command,
    Buffer.concat([length,left,right]));
}

export function verifyAmendedCanvass(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid amended canvass input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-amended-canvass", evidence);
}

/** Verify witnessed opening statements in one SVO1 snapshot. The returned
 * UTF-8 report describes readiness and zero reports, without authorizing opening. */
export function verifyOpening(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid opening input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-opening", evidence);
}

/** Compare a private saved submission with a witnessed admission history.
 * Returns the exact UTF-8 report or refusal without a newline. Use an async
 * pipe even on macOS, where public checks may stage input in a file. */
export async function checkPending(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "check-pending",
    MAX_PENDING_BYTES, MAX_PENDING_RESPONSE_BYTES, pendingShape, pendingResponse);
}

/** Check the same private candidate against two witnessed histories. */
export async function checkPendingPair(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "check-pending-pair",
    MAX_PENDING_PAIR_BYTES, MAX_PENDING_PAIR_RESPONSE_BYTES, pendingPairShape, pendingPairResponse);
}

/** Authenticate the exact SVJ1 file under the independent 32-byte code prefixed to it. */
export async function verifyObserverHistory(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "verify-observer-history",
    observerCodeBytes + observerLimit, observerReplyLimit, observerShape, observerResponse);
}

/** Authenticate an observer packet and check the caller's time window.
 * Prefix the trust code and SVJ1 bytes with now, maximum age and future
 * skew in seconds, each encoded as an unsigned big-endian 64-bit integer. */
export async function assessObserverHistory(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "assess-observer-history",
    observerRecencyLimit, observerReplyLimit, observerRecencyShape, observerRecencyResponse);
}

/** Prefix the exact signed office handout with its independently obtained SHA-256. */
export async function verifyObserverApproval(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "verify-observer-approval",
    32 + approvalFileLimit, approvalReplyLimit, approvalShape, approvalResponse);
}

/** Check the relation between an authenticated office handout and local trust state. */
export async function observerContinuity(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, input: Uint8Array,
): Promise<Uint8Array> {
  return framedCheck(executable, mode, definitionPin, electionCode, input, "observer-continuity",
    continuityInputLimit, continuityReplyLimit, continuityShape, continuityResponse);
}

async function framedCheck<S>(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array, electionCode: Uint8Array,
  input: Uint8Array, command: "verify-receipt-lookup" | "verify-open-receipt" | "verify-admission-receipt" | "verify-amended-receipt" | "check-pending" | "check-pending-pair" | "verify-observer-history" | "assess-observer-history" | "verify-observer-approval" | "observer-continuity",
  limit: number, replyLimit: number,
  describe: (mode: "test" | "live", packet: Uint8Array) => S | undefined,
  validate: (value: unknown, shape: S | undefined, status: number) => Uint8Array,
): Promise<Uint8Array> {
  const observer = command === "observer-continuity" || command === "verify-observer-approval" || command === "verify-observer-history" || command === "assess-observer-history";
  const family = observer ? "observer" : command.startsWith("verify-") ? "receipt" : "pending";
  if ((mode !== "test" && mode !== "live") ||
      !(definitionPin instanceof Uint8Array) || definitionPin.byteLength !== 32 ||
      !(electionCode instanceof Uint8Array) || electionCode.byteLength !== 32 ||
      !(input instanceof Uint8Array) || input.byteLength > limit)
    throw RangeError("invalid " + family + " input");
  const hex = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, 32).toString("hex");
  const args = [command, mode, hex(definitionPin), hex(electionCode)];
  const request = Buffer.from(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
  try {
    const shape = describe(mode, request);
    return await new Promise<Uint8Array>((resolve, reject) => {
      const fail = () => reject(Error(family + "-verifier-failure"));
      const child = execFile(executable, args, {
        env: {}, encoding: "buffer", timeout: 120000, maxBuffer: replyLimit + 1,
      }, (error, stdout, stderr) => {
        if ((error && error.code !== 1) || stderr.length !== 0 || stdout.at(-1) !== 10) return fail();
        try {
          resolve(validate(stdout.subarray(0, -1), shape, error ? 1 : 0));
        } catch {
          fail();
        }
      });
      if (!child.stdin) return fail();
      child.stdin.on("error", fail);
      // Both observer commands reject live mode before reading stdin. A large
      // write could race its refusal and turn a valid verdict into EPIPE.
      child.stdin.end(observer && mode === "live" ? undefined : request);
    });
  } finally {
    request.fill(0);
  }
}

export function verifyAdmissions(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid admissions input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-admissions", evidence);
}

export function verifyDefinition(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid definition input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-definition", evidence);
}

export function verifyAmendedBallot(
  executable: string, mode: "test" | "live", definitionPin: Uint8Array,
  electionCode: Uint8Array, evidence: Uint8Array,
): Uint8Array {
  if (!(evidence instanceof Uint8Array) || evidence.byteLength > tallyLimit)
    throw RangeError("invalid amended-ballot input");
  return checkViews(executable, mode, definitionPin, electionCode, "verify-amended-ballot", evidence);
}

const maxEvidence = 4 * 1024 * 1024;

function checkViews(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  command: "verify-recorded" | "verify-extension" | "verify-tally" | "verify-open-tally" | "verify-disposition" | "verify-amended-tally" | Comparison | "verify-definition" | "verify-amended-ballot" | "verify-opening" | "verify-admissions" | "verify-amended-canvass",
  input: Uint8Array,
): Uint8Array {
  if (
    (mode !== "test" && mode !== "live") ||
    !(definitionPin instanceof Uint8Array) ||
    definitionPin.byteLength !== 32 ||
    !(electionCode instanceof Uint8Array) ||
    electionCode.byteLength !== 32
  )
    throw RangeError("invalid recorded-ballot input");
  const pin = Buffer.from(definitionPin).toString("hex");
  const code = Buffer.from(electionCode).toString("hex");
  const detailed = command === "verify-agreement-report" || command === "verify-amended-agreement-report";
  const large = command === "verify-open-tally" || command === "verify-disposition" || command === "verify-tally" || command === "verify-amended-tally" ||
    command === "verify-definition" || command === "verify-admissions" || command === "verify-amended-canvass";
  const cap = command === "verify-opening" ? MAX_OPENING_RESPONSE_BYTES + 1 :
    detailed ? MAX_AGREEMENT_REPORT_BYTES + 1 : large ? tallyLimit + 1 : 1024;
  const result = runPublicVerifier(executable, [command, mode, pin, code], input, cap);
  if (result.error) throw result.error;
  if (command === "verify-open-tally") {
    if (result.stderr.length || result.stdout.at(-1) !== 10) throw Error("invalid-open-tally-response");
    return openTallyResponse(result.stdout.subarray(0, -1), openTallyShape(input), mode, result.status);
  }
  if (command === "verify-disposition") {
    if (result.stdout.at(-1) !== 10) throw Error("incomplete disposition response");
    return dispositionResponse(result.stdout.subarray(0, -1), dispositionShape(input), result.status);
  }
  if (command === "verify-amended-canvass") {
    if (result.stdout.at(-1) !== 10) throw Error("incomplete canvass response");
    return canvassResponse(result.stdout.subarray(0, -1), canvassShape(input), result.status);
  }
  if (command === "verify-opening") {
    if (result.stdout.at(-1) !== 10) throw Error("incomplete opening response");
    return openingResponse(result.stdout.subarray(0, -1), openingShape(input), result.status);
  }
  if (command === "verify-admissions") {
    if (result.stdout.at(-1) !== 10) throw Error("incomplete admissions response");
    return admissionResponse(result.stdout.subarray(0, -1), admissionShape(input), result.status);
  }
  if (command === "verify-definition") {
    if (result.stdout.at(-1) !== 10) throw Error("incomplete definition response");
    const { entryCount, amendmentCount } = definitionShape(input);
    return definitionResponse(result.stdout.subarray(0, -1), entryCount, amendmentCount, result.status);
  }
  if (detailed || command === "verify-agreement" || command === "verify-amended-agreement") {
    const shape = command === "verify-agreement" || command === "verify-agreement-report"
      ? tallyShape : amendedTallyShape;
    if (result.stdout.at(-1) !== 10) throw Error("incomplete agreement response");
    const split = 4 + new DataView(input.buffer, input.byteOffset, 4).getUint32(0);
    const decode = detailed ? agreementReportResponse : agreementResponse;
    return decode(result.stdout.subarray(0,-1), shape(input.subarray(4, split)).size,
      shape(input.subarray(split)).size, result.status);
  }
  if (command === "verify-tally" || command === "verify-amended-tally") {
    if (result.stdout.at(-1) !== 10) throw Error("incomplete tally response");
    const shape = command === "verify-tally" ? tallyShape(input) : amendedTallyShape(input);
    return tallyResponse(result.stdout.subarray(0, -1), shape, result.status);
  }
  const answer = result.stdout.toString("utf8");
  const success = command === "verify-recorded" || command === "verify-amended-ballot"
    ? /^recorded [0-9a-f]{64} [0-9a-f]{64} (0|[1-9][0-9]*)\n$/
    : /^consistent [0-9a-f]{64} [1-9][0-9]* [0-9a-f]{64} [1-9][0-9]*\n$/;
  if (
    (result.status === 0 && success.test(answer) &&
      (command !== "verify-amended-ballot" ||
        answer.endsWith(" " + (definitionShape(input.subarray(4)).entryCount - 1) + "\n"))) ||
    (result.status === 1 && /^refuse [a-z][a-z0-9.-]{0,127}\n$/.test(answer))
  )
    return result.stdout.subarray(0, -1);
  throw Error("Invalid SafeVote recorded-ballot response");
}

/** Match the verified recording to a tracker saved separately by the voter. */
export function verifyMyRecording(
  executable: string,
  mode: "test" | "live",
  definitionPin: Uint8Array,
  electionCode: Uint8Array,
  evidence: Uint8Array,
  savedTracker: Uint8Array,
): Uint8Array {
  if (!(savedTracker instanceof Uint8Array) || savedTracker.byteLength !== 32)
    throw RangeError("expected a 32-byte saved tracker");
  const expected = Buffer.from(savedTracker).toString("hex");
  const reply = verifyRecorded(executable, mode, definitionPin, electionCode, evidence);
  const text = Buffer.from(reply).toString("utf8");
  if (text.startsWith("recorded ") && !text.startsWith(`recorded ${expected} `))
    return Buffer.from("refuse host.tracker-mismatch");
  return reply;
}
