import { receiptLookupResponse } from "../clients/typescript/receipt-lookup-response.ts";
import {
  amendedReceiptResponse,
  selectorBytes,
} from "../clients/typescript/amended-receipt-response.ts";
// Async host for a trusted, bundled format2-thread.ts. No network, implicit
// fallback to the caller thread, or queue of pending requests.
import {
  checkEntryInput,
  checkedEntryResult,
  entryLimit,
} from "../clients/typescript/log-entry.ts";
import {
  dispositionResponse,
  dispositionShape,
} from "../clients/typescript/disposition-response.ts";
import { canvassResponse, canvassShape } from "../clients/typescript/canvass-response.ts";
import { openingResponse, openingShape } from "../clients/typescript/opening-response.ts";
import { admissionResponse, admissionShape } from "../clients/typescript/admission-response.ts";
import { definitionResponse, definitionShape } from "../clients/typescript/definition-response.ts";
import { agreementReportResponse } from "../clients/typescript/agreement-report-response.ts";
import { reviewResponse } from "../clients/typescript/review-response.ts";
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
import type {
  Check,
  Entry,
  Format2,
  CheckpointTrust,
  CheckpointResult,
  RecordedResult,
} from "./format2.ts";
import {
  bounded,
  checkOperation,
  maxBytes,
  proofInputs,
  snapshot,
  checkpointInput,
  checkpointResult,
  receiptInput,
  receiptResult,
  type AgreementKind,
  agreementInput,
  reviewInput,
  packetInput,
  continuityInput,
  continuityResponse,
  approvalInput,
  approvalResponse,
  observerInput,
  observerRecencyInput,
  observerRecencyResponse,
  observerResponse,
  openReceiptInput,
  openReceiptResponse,
  pendingInput,
  pendingPairInput,
  pendingPairResponse,
  pendingResponse,
  recordedInput,
  extensionInput,
  extensionResult,
  requestedPosition,
  amendedPosition,
  recordedResult,
  savedTrackerCheck,
} from "./format2-input.ts";

export type WorkerFormat2 = {
  [K in keyof Format2]: (...args: Parameters<Format2[K]>) => Promise<ReturnType<Format2[K]>>;
} & { close(): void };

export type Job =
  | {
      kind:
        | "recorded"
        | "extension"
        | "disposition"
        | "tally"
        | "open-tally"
        | "review"
        | AgreementKind
        | "definition"
        | "amended-ballot"
        | "pending"
        | "pending-pair"
        | "observer-continuity"
        | "observer-approval"
        | "observer-history"
        | "observer-recency"
        | "opening"
        | "admissions"
        | "amended-canvass"
        | "receipt-lookup"
        | "open-receipt"
        | "amended-receipt"
        | "amended-tally";
      mode: "test" | "live";
      bytes: Uint8Array<ArrayBuffer>;
    }
  | {
      kind: "receipt";
      trust: CheckpointTrust;
      entry: Uint8Array;
      index: number;
      proof: Uint8Array[];
      note: Uint8Array;
    }
  | { kind: "checkpoint"; trust: CheckpointTrust; note: Uint8Array }
  | { kind: "decode-log-entry"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "init"; binary: Uint8Array<ArrayBuffer> }
  | { kind: "check"; entry: Entry; depth: number; size: number; bytes: Uint8Array<ArrayBuffer> }
  | {
      kind: "inclusion" | "consistency";
      a: number;
      b: number;
      first: Uint8Array;
      second: Uint8Array;
      path: Uint8Array[];
    };

function recordedReply(value: unknown, expected: number): RecordedResult {
  if (value && typeof value === "object" && "ok" in value) {
    if (
      value.ok === false &&
      "error" in value &&
      typeof value.error === "string" &&
      /^[a-z][a-z0-9.-]{0,127}$/.test(value.error) &&
      Object.keys(value).length === 2
    )
      return { ok: false, error: value.error };
    if (
      value.ok === true &&
      "tracker" in value &&
      "root" in value &&
      "index" in value &&
      Object.keys(value).length === 4
    )
      return recordedResult(value.tracker, value.root, value.index, expected);
  }
  throw Error("wasm-reply");
}

function checkpointReply(value: unknown, count: number, threshold: number): CheckpointResult {
  if (value && typeof value === "object" && "ok" in value) {
    if (
      value.ok === false &&
      "error" in value &&
      typeof value.error === "string" &&
      /^[a-z][a-z0-9.-]{0,127}$/.test(value.error)
    )
      return { ok: false, error: value.error };
    if (value.ok === true && "root" in value && "size" in value && "cosigners" in value)
      return checkpointResult(value.size, value.root, value.cosigners, count, threshold);
  }
  throw Error("wasm-reply");
}

function checkReply(entry: Entry, length: number, value: unknown): Check {
  if (typeof value === "object" && value !== null && "ok" in value) {
    if (
      value.ok === false &&
      "error" in value &&
      typeof value.error === "string" &&
      /^[a-z][a-z0-9.-]{0,127}$/.test(value.error)
    )
      return { ok: false, error: value.error };
    if (
      value.ok === true &&
      "consumed" in value &&
      typeof value.consumed === "number" &&
      bounded(value.consumed, length) &&
      value.consumed > 0 &&
      (entry === "prefix" || value.consumed === length)
    ) {
      const consumed = value.consumed;
      if (entry !== "log-entry" && !("leaf" in value)) return { ok: true, consumed };
      if (
        entry === "log-entry" &&
        "leaf" in value &&
        value.leaf instanceof Uint8Array &&
        value.leaf.byteLength === 32
      )
        return { ok: true, consumed, leaf: new Uint8Array(value.leaf) };
    }
  }
  throw Error("wasm-reply");
}

/** One session per worker. Aborting the signal terminates the session, even during startup. */
export async function createFormat2Worker(
  binary: Uint8Array,
  source: string,
  { signal, timeoutMs = 30_000 }: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<WorkerFormat2> {
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  if (
    !(binary instanceof Uint8Array) ||
    binary.byteLength > 16 * 1024 * 1024 ||
    typeof source !== "string" ||
    source.length > 1048576 ||
    !bounded(timeoutMs, 2147483647) ||
    timeoutMs === 0
  )
    throw RangeError("invalid-format2-worker");
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } catch {
    URL.revokeObjectURL(url);
    throw Error("wasm-worker");
  }
  let closed = false;
  let sequence = 0;
  let pending:
    | { reject: (error: Error) => void; receive: (data: unknown) => void; timer: number }
    | undefined;
  function stop(error: Error): void {
    if (closed) return;
    closed = true;
    worker.terminate();
    signal?.removeEventListener("abort", abort);
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
  }
  function abort(): void {
    stop(new DOMException("Cancelled", "AbortError"));
  }
  signal?.addEventListener("abort", abort, { once: true });
  worker.addEventListener("error", (event) => {
    event.preventDefault();
    stop(Error("wasm-worker"));
  });
  worker.addEventListener("messageerror", () => stop(Error("wasm-worker")));
  worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    if (!pending) stop(Error("wasm-reply"));
    else pending.receive(data);
  });
  function available(): void {
    if (closed) throw Error("wasm-closed");
    if (pending) throw Error("wasm-busy");
  }
  function request<T>(
    job: Job,
    read: (value: unknown) => T,
    transfer: Transferable[] = [],
  ): Promise<T> {
    available();
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => stop(Error("wasm-timeout")), timeoutMs);
      pending = {
        reject,
        timer,
        receive(data) {
          try {
            if (
              typeof data !== "object" ||
              data === null ||
              !("id" in data) ||
              data.id !== id ||
              !("value" in data)
            )
              throw Error("wasm-reply");
            const result = read(data.value);
            clearTimeout(timer);
            pending = undefined;
            resolve(result);
          } catch {
            stop(Error("wasm-reply"));
          }
        },
      };
      try {
        worker.postMessage({ id, job }, transfer);
      } catch {
        stop(Error("wasm-worker"));
      }
    });
  }
  try {
    const copy = snapshot(binary, 16 * 1024 * 1024);
    await request(
      { kind: "init", binary: copy },
      (value) => {
        if (value !== "ready") throw Error("wasm-reply");
      },
      [copy.buffer],
    );
  } catch (error) {
    stop(Error("wasm-worker"));
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
  async function verifyProof(
    kind: "inclusion" | "consistency",
    a: number,
    b: number,
    x: Uint8Array,
    y: Uint8Array,
    path: readonly Uint8Array[],
  ): Promise<boolean> {
    available();
    const hashes = proofInputs(a, b, x, y, path);
    if (!hashes) return false;
    const [first, second, ...rest] = hashes;
    return request(
      {
        kind,
        a,
        b,
        first: snapshot(first, 32),
        second: snapshot(second, 32),
        path: rest.map((h) => snapshot(h, 32)),
      },
      (value) => {
        if (typeof value !== "boolean") throw Error("wasm-reply");
        return value;
      },
    );
  }
  const agreement =
    (kind: AgreementKind): WorkerFormat2["verifyAgreement"] =>
    async (mode, definitionPin, electionCode, left, right) => {
      available();
      const { bytes, leftSize, rightSize } = agreementInput(
        kind,
        mode,
        definitionPin,
        electionCode,
        left,
        right,
      );
      return request(
        { kind, mode, bytes },
        (value) =>
          (kind === "agreement-report" || kind === "amended-agreement-report"
            ? agreementReportResponse
            : agreementResponse)(value, leftSize, rightSize),
        [bytes.buffer],
      );
    };
  const verifyRecorded: WorkerFormat2["verifyRecorded"] = async (
    mode,
    definitionPin,
    electionCode,
    evidence,
  ) => {
    available();
    const bytes = recordedInput(mode, definitionPin, electionCode, evidence);
    const expected = requestedPosition(bytes);
    return request({ kind: "recorded", mode, bytes }, (value) => recordedReply(value, expected), [
      bytes.buffer,
    ]);
  };
  return {
    async decodeLogEntry(input) {
      available();
      checkEntryInput(input);
      const bytes = snapshot(input, entryLimit);
      const size = bytes.length;
      return request(
        { kind: "decode-log-entry", bytes },
        (value) => checkedEntryResult(value, size),
        [bytes.buffer],
      );
    },
    async check(entry, { depth, size }, input) {
      available();
      checkOperation(entry, depth, size, input);
      const bytes = snapshot(input, maxBytes);
      const length = bytes.byteLength;
      return request(
        { kind: "check", entry, depth, size, bytes },
        (value) => checkReply(entry, length, value),
        [bytes.buffer],
      );
    },
    async verifyCheckpoint(policy, signed) {
      available();
      const { trust, note } = checkpointInput(policy, signed);
      return request(
        { kind: "checkpoint", trust, note },
        (value) => checkpointReply(value, trust.witnesses.length, trust.threshold),
        [note.buffer],
      );
    },
    verifyRecorded,
    async verifyReceiptLookup(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(
        mode,
        definitionPin,
        electionCode,
        evidence,
        tallyLimit + selectorBytes,
      );
      const { size } = tallyShape(bytes.subarray(64 + selectorBytes));
      return request(
        { kind: "receipt-lookup", mode, bytes },
        (value) => receiptLookupResponse(value, size),
        [bytes.buffer],
      );
    },
    async verifyOpenReceipt(mode, definitionPin, electionCode, evidence) {
      available();
      const { bytes, shape } = openReceiptInput(mode, definitionPin, electionCode, evidence);
      try {
        return await request(
          { kind: "open-receipt", mode, bytes },
          (value) => openReceiptResponse(value, shape),
          [bytes.buffer],
        );
      } finally {
        // A failed transfer leaves this worker-owned snapshot on the caller thread.
        if (bytes.byteLength) bytes.fill(0);
      }
    },
    async verifyAmendedReceipt(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(
        mode,
        definitionPin,
        electionCode,
        evidence,
        tallyLimit + selectorBytes,
      );
      const { size } = amendedTallyShape(bytes.subarray(64 + selectorBytes));
      return request(
        { kind: "amended-receipt", mode, bytes },
        (value) => amendedReceiptResponse(value, size),
        [bytes.buffer],
      );
    },
    async verifyAmendedTally(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = amendedTallyShape(bytes.subarray(64));
      return request(
        { kind: "amended-tally", mode, bytes },
        (value) => tallyResponse(value, shape),
        [bytes.buffer],
      );
    },
    async verifyAmendedCanvass(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = canvassShape(bytes.subarray(64));
      return request(
        { kind: "amended-canvass", mode, bytes },
        (value) => canvassResponse(value, shape),
        [bytes.buffer],
      );
    },
    async checkPending(mode, definitionPin, electionCode, input) {
      available();
      const { bytes, shape } = pendingInput(mode, definitionPin, electionCode, input);
      return request({ kind: "pending", mode, bytes }, (value) => pendingResponse(value, shape), [
        bytes.buffer,
      ]);
    },
    async checkPendingPair(mode, definitionPin, electionCode, input) {
      available();
      const { bytes, shape } = pendingPairInput(mode, definitionPin, electionCode, input);
      return request(
        { kind: "pending-pair", mode, bytes },
        (value) => pendingPairResponse(value, shape),
        [bytes.buffer],
      );
    },
    async observerContinuity(mode, definitionPin, electionCode, input) {
      available();
      const { bytes, shape } = continuityInput(mode, definitionPin, electionCode, input);
      return request(
        { kind: "observer-continuity", mode, bytes },
        (value) => continuityResponse(value, shape),
        [bytes.buffer],
      );
    },
    async verifyObserverApproval(mode, definitionPin, electionCode, input) {
      available();
      const { bytes, shape } = approvalInput(mode, definitionPin, electionCode, input);
      return request(
        { kind: "observer-approval", mode, bytes },
        (value) => approvalResponse(value, shape),
        [bytes.buffer],
      );
    },
    async verifyObserverHistory(mode, definitionPin, electionCode, input) {
      available();
      const { bytes, shape } = observerInput(mode, definitionPin, electionCode, input);
      return request(
        { kind: "observer-history", mode, bytes },
        (value) => observerResponse(value, shape),
        [bytes.buffer],
      );
    },
    async assessObserverHistory(mode, definitionPin, electionCode, input) {
      available();
      const { bytes, shape } = observerRecencyInput(mode, definitionPin, electionCode, input);
      return request(
        { kind: "observer-recency", mode, bytes },
        (value) => observerRecencyResponse(value, shape),
        [bytes.buffer],
      );
    },
    async verifyOpening(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = openingShape(bytes.subarray(64));
      return request({ kind: "opening", mode, bytes }, (value) => openingResponse(value, shape), [
        bytes.buffer,
      ]);
    },
    async verifyAdmissions(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = admissionShape(bytes.subarray(64));
      return request(
        { kind: "admissions", mode, bytes },
        (value) => admissionResponse(value, shape),
        [bytes.buffer],
      );
    },
    async verifyDefinition(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const { entryCount, amendmentCount } = definitionShape(bytes.subarray(64));
      return request(
        { kind: "definition", mode, bytes },
        (value) => definitionResponse(value, entryCount, amendmentCount),
        [bytes.buffer],
      );
    },
    async verifyAmendedBallot(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const expected = amendedPosition(bytes);
      return request(
        { kind: "amended-ballot", mode, bytes },
        (value) => recordedReply(value, expected),
        [bytes.buffer],
      );
    },
    async verifyDisposition(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = dispositionShape(bytes.subarray(64));
      return request(
        { kind: "disposition", mode, bytes },
        (value) => dispositionResponse(value, shape),
        [bytes.buffer],
      );
    },
    async verifyTally(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence);
      const shape = tallyShape(bytes.subarray(64));
      return request({ kind: "tally", mode, bytes }, (value) => tallyResponse(value, shape), [
        bytes.buffer,
      ]);
    },
    async verifyOpenTally(mode, definitionPin, electionCode, evidence) {
      available();
      const bytes = packetInput(mode, definitionPin, electionCode, evidence, openTallyLimit);
      const shape = openTallyShape(bytes.subarray(64));
      return request(
        { kind: "open-tally", mode, bytes },
        (value) => openTallyResponse(value, shape, mode),
        [bytes.buffer],
      );
    },
    async verifyReview(mode, definitionPin, electionCode, policy, left, right) {
      available();
      const { bytes, shape } = reviewInput(mode, definitionPin, electionCode, policy, left, right);
      return request({ kind: "review", mode, bytes }, (value) => reviewResponse(value, shape), [
        bytes.buffer,
      ]);
    },
    verifyAgreement: agreement("agreement"),
    verifyAmendedAgreement: agreement("amended-agreement"),
    verifyAgreementReport: agreement("agreement-report"),
    verifyAmendedAgreementReport: agreement("amended-agreement-report"),
    async verifyExtension(mode, definitionPin, electionCode, earlier, later) {
      available();
      const { bytes, first, second } = extensionInput(
        mode,
        definitionPin,
        electionCode,
        earlier,
        later,
      );
      return request(
        { kind: "extension", mode, bytes },
        (value) => extensionResult(value, first, second),
        [bytes.buffer],
      );
    },
    async verifyMyRecording(mode, definitionPin, electionCode, evidence, savedTracker) {
      const compare = savedTrackerCheck(savedTracker);
      return compare(await verifyRecorded(mode, definitionPin, electionCode, evidence));
    },
    async verifyReceipt(policy, raw, index, path, signed) {
      available();
      const { trust, note, entry, proof } = receiptInput(policy, raw, index, path, signed);
      return request(
        { kind: "receipt", trust, entry, index, proof, note },
        (value) => {
          const checkpoint = checkpointReply(value, trust.witnesses.length, trust.threshold);
          if (!checkpoint.ok) return checkpoint;
          if (!value || typeof value !== "object" || !("index" in value) || !("leaf" in value))
            throw Error("wasm-reply");
          return receiptResult(checkpoint, index, value.index, value.leaf);
        },
        [entry.buffer, note.buffer],
      );
    },
    verifyInclusion: (i, n, leaf, path, root) => verifyProof("inclusion", i, n, leaf, root, path),
    verifyConsistency: (a, b, x, y, path) => verifyProof("consistency", a, b, x, y, path),
    close: () => stop(Error("wasm-closed")),
  };
}
