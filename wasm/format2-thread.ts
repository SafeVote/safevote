// Bundle as a dedicated worker. All binary verification stays in the same
// synchronous host and Lean instance used by the direct client.
import { createFormat2, type Format2 } from "./format2.ts";
import type { Job } from "./format2-worker.ts";

let verifier: Format2 | undefined;

async function execute(job: Job): Promise<unknown> {
  if (job.kind === "init") {
    if (verifier) throw Error("wasm-init");
    verifier = await createFormat2(job.binary);
    return "ready";
  }
  if (!verifier) throw Error("wasm-init");
  switch (job.kind) {
    case "open-receipt":
    case "pending-pair":
    case "pending": {
      const { bytes } = job;
      try {
        const args = [
          job.mode,
          bytes.subarray(0, 32),
          bytes.subarray(32, 64),
          bytes.subarray(64),
        ] as const;
        if (job.kind === "open-receipt") return verifier.verifyOpenReceipt(...args);
        return job.kind === "pending-pair"
          ? verifier.checkPendingPair(...args)
          : verifier.checkPending(...args);
      } finally {
        bytes.fill(0);
      }
    }
    case "review": {
      const { bytes } = job;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const end = 68 + view.getUint32(64);
      const cut = end + 4 + view.getUint32(end);
      return verifier.verifyReview(
        job.mode,
        bytes.subarray(0, 32),
        bytes.subarray(32, 64),
        bytes.subarray(68, end),
        bytes.subarray(end + 4, cut),
        bytes.subarray(cut),
      );
    }
    case "agreement-report":
    case "amended-agreement-report":
    case "amended-agreement":
    case "agreement":
    case "extension": {
      const cut = 68 + new DataView(job.bytes.buffer, job.bytes.byteOffset).getUint32(64);
      const args = [
        job.mode,
        job.bytes.subarray(0, 32),
        job.bytes.subarray(32, 64),
        job.bytes.subarray(68, cut),
        job.bytes.subarray(cut),
      ] as const;
      if (job.kind === "agreement-report") return verifier.verifyAgreementReport(...args);
      if (job.kind === "amended-agreement-report")
        return verifier.verifyAmendedAgreementReport(...args);
      if (job.kind === "amended-agreement") return verifier.verifyAmendedAgreement(...args);
      return job.kind === "agreement"
        ? verifier.verifyAgreement(...args)
        : verifier.verifyExtension(...args);
    }
    case "receipt-lookup":
    case "amended-receipt":
    case "amended-tally":
    case "amended-canvass":
    case "observer-continuity":
    case "observer-approval":
    case "observer-history":
    case "observer-recency":
    case "opening":
    case "admissions":
    case "definition":
    case "amended-ballot":
    case "disposition":
    case "tally":
    case "open-tally":
    case "recorded": {
      const args = [
        job.mode,
        job.bytes.subarray(0, 32),
        job.bytes.subarray(32, 64),
        job.bytes.subarray(64),
      ] as const;
      if (job.kind === "receipt-lookup") return verifier.verifyReceiptLookup(...args);
      if (job.kind === "amended-receipt") return verifier.verifyAmendedReceipt(...args);
      if (job.kind === "amended-tally") return verifier.verifyAmendedTally(...args);
      if (job.kind === "amended-canvass") return verifier.verifyAmendedCanvass(...args);
      if (job.kind === "observer-recency") return verifier.assessObserverHistory(...args);
      if (job.kind === "observer-continuity") return verifier.observerContinuity(...args);
      if (job.kind === "observer-approval") return verifier.verifyObserverApproval(...args);
      if (job.kind === "observer-history") return verifier.verifyObserverHistory(...args);
      if (job.kind === "opening") return verifier.verifyOpening(...args);
      if (job.kind === "admissions") return verifier.verifyAdmissions(...args);
      if (job.kind === "definition") return verifier.verifyDefinition(...args);
      if (job.kind === "amended-ballot") return verifier.verifyAmendedBallot(...args);
      if (job.kind === "disposition") return verifier.verifyDisposition(...args);
      if (job.kind === "tally") return verifier.verifyTally(...args);
      if (job.kind === "open-tally") return verifier.verifyOpenTally(...args);
      return verifier.verifyRecorded(...args);
    }
    case "receipt":
      return verifier.verifyReceipt(job.trust, job.entry, job.index, job.proof, job.note);
    case "checkpoint":
      return verifier.verifyCheckpoint(job.trust, job.note);
    case "decode-log-entry":
      return verifier.decodeLogEntry(job.bytes);
    case "check":
      return verifier.check(job.entry, { depth: job.depth, size: job.size }, job.bytes);
    case "inclusion":
      return verifier.verifyInclusion(job.a, job.b, job.first, job.path, job.second);
    case "consistency":
      return verifier.verifyConsistency(job.a, job.b, job.first, job.second, job.path);
    default:
      throw Error("wasm-operation");
  }
}

// Never forward exception messages or echo inputs across the worker boundary.
globalThis.addEventListener("message", ({ data }: MessageEvent<{ id: number; job: Job }>) => {
  void execute(data.job)
    .then((value) => postMessage({ id: data.id, value }))
    .catch(() => postMessage(null));
});
globalThis.addEventListener("messageerror", () => postMessage(null));
