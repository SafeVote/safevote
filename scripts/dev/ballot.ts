// Synthetic city rehearsal only. The caller supplies trusted worker bundles,
// modules and independent election pins. No transport or persisted voter state.
import {
  beginSelection,
  checkReissue,
  presentDraft,
  type PresentationInput,
  type DraftSource,
} from "../../wasm/draft-worker.ts";
import {
  pendingEvidence,
  type Pending,
  type PendingReport,
  type ReceiptQuery,
  type PendingPairReport,
} from "../../ui/format2-voter/pending.ts";
import type { ReceiptLookup } from "../../clients/typescript/receipt-lookup-response.ts";
import { receiptEvidence } from "../../ui/receipt/request.ts";
import { onBackground } from "../../wasm/draft-lifecycle.ts";
import { withDraftSeed } from "./draft-seed.ts";
import { encodeChallenge } from "./challenge-packet.ts";
import { approvalCheck, continuityCheck, observerCheck } from "./observer-check.ts";
import type { ContinuityCheck } from "../../clients/typescript/observer-continuity.ts";
import type { VerifiedApproval } from "../../clients/typescript/observer-input.ts";
import { snapshot } from "../../wasm/format2-input.ts";
import { createFormat2Worker } from "../../wasm/format2-worker.ts";

export interface BallotAssets {
  draft: Uint8Array;
  draftThread: string;
  publicCore: Uint8Array;
  publicThread: string;
}
export type BallotInput = PresentationInput;
export type Evidence = Pick<BallotInput, "pin" | "code" | "evidence">;
export interface TallyReport {
  root: string;
  size: number;
  canvassRoot: string;
  counted: number;
  votingUnknown: string[];
  canvassUnknown: string[];
  contests: {
    id: string;
    unknown: string[];
    groups: { cells: { unit: string; category: string }[]; ballots: number; totals: number[] }[];
  }[];
}
export interface DispositionReport extends TallyReport {
  ballots: { position: number; tracker: string; revision: number; counted: boolean }[];
}
interface Reports {
  checkPending: PendingReport;
  checkPendingPair: PendingPairReport;
  verifyDisposition: DispositionReport;
  verifyReceiptLookup: ReceiptLookup;
  verifyTally: TallyReport;
}
export type ObserverRecency = "recent" | "outside-window";
/** The voter sees the commitment before choosing whether to sign or discard it. */
export interface DraftDecision {
  signal: AbortSignal;
  decide(tracker: Uint8Array): Promise<"sign" | "challenge">;
  /** Borrows the discarded draft until settlement or cancellation. A recipient
   * that needs to retain or transfer it must take its own copy. */
  disclose?(packet: Uint8Array, signal: AbortSignal): Promise<void>;
}

/** A terminal result on the non-signing path. No packet can accompany this result. */
export class DraftChecked extends Error {
  readonly matched: boolean;

  constructor(matched: boolean) {
    super(matched ? "draft-checked" : "draft-mismatch");
    this.matched = matched;
  }
}

async function waitForDecision<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let stop: (reason: Error) => void;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  const abort = () => stop(new DOMException("Cancelled", "AbortError"));
  const timer = setTimeout(() => stop(Error("decision-timeout")), 120000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([action(), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export interface BallotClient {
  observerContinuity: ContinuityCheck;
  verifyObserverApproval(
    input: Pick<Evidence, "pin" | "code">,
    fingerprint: string,
    bytes: Uint8Array,
  ): Promise<VerifiedApproval>;
  assessObserverHistory(
    input: Pick<Evidence, "pin" | "code">,
    packet: Uint8Array,
  ): Promise<ObserverRecency>;
  prepare(
    input: BallotInput,
    choice: "yes" | "no" | null,
    sign: (message: Uint8Array, tracker?: Uint8Array) => Promise<Uint8Array>,
    presentation?: Uint8Array,
    decision?: DraftDecision,
  ): Promise<{ submission: Uint8Array; tracker: Uint8Array }>;
  checkReissue(
    input: BallotInput & { nextEvidence: Uint8Array; replacement: Uint8Array },
  ): Promise<Uint8Array>;
  checkPending(
    input: Evidence,
    saved: Pending,
    query?: ReceiptQuery,
  ): Promise<Reports["checkPending"]>;
  checkPendingPair(input: Evidence, saved: Pending, second: Uint8Array): Promise<PendingPairReport>;
  verifyDisposition(input: Evidence): Promise<DispositionReport>;
  verifyReceiptLookup(
    input: Evidence,
    saved: { tracker: string; revision: number },
  ): Promise<ReceiptLookup>;
  verifyTally(input: Evidence): Promise<TallyReport>;
}

const mib = 1024 * 1024;

/** Both hosts prepare the synthetic city ballot with the same one-shot review. */
export function prepareCity(
  draft: Uint8Array,
  draftThread: DraftSource,
  lifetime?: AbortSignal,
): BallotClient["prepare"] {
  return async (input, choice, sign, presentation, decision) => {
    if (choice !== null && choice !== "yes" && choice !== "no") throw RangeError("invalid-choice");
    // Bind every step to one snapshot, even if the caller edits its inputs.
    // A signer borrows the statement and a separate tracker copy and owns its signature.
    const owned = new Set<Uint8Array>();
    function keep(bytes: Uint8Array) {
      owned.add(bytes);
      return bytes;
    }
    function discard(bytes: Uint8Array) {
      if (owned.delete(bytes) && bytes.byteLength) bytes.fill(0);
    }
    function clear() {
      owned.forEach(discard);
    }
    decision?.signal.throwIfAborted();
    lifetime?.throwIfAborted();
    const foreground = new AbortController();
    const signal = decision ? foreground.signal : lifetime;
    const sources = decision ? [decision.signal, ...(lifetime ? [lifetime] : [])] : [];
    function forwardAbort(this: AbortSignal) {
      foreground.abort(this.reason);
    }
    const options = signal && { signal };
    for (const source of sources) source.addEventListener("abort", forwardAbort, { once: true });
    const off =
      decision && typeof document !== "undefined"
        ? onBackground(() => foreground.abort())
        : undefined;
    signal?.addEventListener("abort", clear, { once: true });
    try {
      const saved = {
        pin: keep(snapshot(input.pin, 32)),
        code: keep(snapshot(input.code, 32)),
        evidence: keep(snapshot(input.evidence, 16 * mib)),
        handle: keep(snapshot(input.handle, 32)),
        credential: keep(snapshot(input.credential, mib)),
      };
      // Lean checks the digest of the exact bytes displayed before signing.
      let view: Uint8Array;
      if (presentation === undefined) {
        const shown = await presentDraft(draft, draftThread, saved, options);
        if (!shown.ok) throw Error(shown.error);
        view = keep(shown.presentation);
      } else {
        view = keep(snapshot(presentation, 16 * mib));
      }
      function seal(seed: Uint8Array) {
        return beginSelection(
          draft,
          draftThread,
          {
            ...saved,
            presentation: view,
            seed,
            selections: [["city", choice === null ? [] : [choice]]],
          },
          options,
        );
      }
      // Only the interactive path may need a second encryption. This private
      // copy has the same lifetime as the choice, never the signing handoff.
      let held: Uint8Array | undefined;
      function release() {
        if (held) discard(held);
        discard(saved.handle);
        discard(saved.credential);
        discard(view);
      }
      const review = await withDraftSeed(signal, (seed) => {
        if (decision) held = keep(seed.slice());
        const preparing = seal(seed);
        if (!decision) release();
        return preparing;
      });
      if (!review.ok) throw Error(review.error);
      keep(review.tracker);
      let signature: Uint8Array;
      try {
        try {
          signal?.throwIfAborted();
          if (decision) {
            if (!held || !signal) throw Error("missing-review");
            const action = await waitForDecision(signal, () =>
              decision.decide(review.tracker.slice()),
            );
            signal.throwIfAborted();
            if (action === "challenge") {
              // Retire the signable token before replaying in a fresh worker.
              await review.cancel();
              signal.throwIfAborted();
              const disclose = decision.disclose?.bind(decision);
              const packet =
                disclose &&
                keep(
                  encodeChallenge({
                    choice,
                    seed: held,
                    handle: saved.handle,
                    credential: saved.credential,
                    evidence: saved.evidence,
                    presentation: view,
                    statement: review.signingInput,
                  }),
                );
              const replay = seal(held);
              release();
              const second = await replay;
              if (!second.ok) throw Error(second.error);
              second.signingInput.fill(0);
              second.tracker.fill(0);
              const matched = await second.challenge(review.signingInput, review.tracker);
              signal.throwIfAborted();
              if (packet && disclose) {
                try {
                  await waitForDecision(signal, () => disclose(packet, signal));
                  signal.throwIfAborted();
                } catch (error) {
                  foreground.abort(error);
                  throw error;
                } finally {
                  discard(packet);
                }
              }
              throw new DraftChecked(matched);
            }
            if (action !== "sign") throw Error("invalid-draft-decision");
            release();
          }
          const signingTracker = keep(review.tracker.slice());
          try {
            signature = await sign(review.signingInput, signingTracker);
          } finally {
            discard(signingTracker);
          }
        } finally {
          if (review.signingInput.byteLength) review.signingInput.fill(0);
        }
        signal?.throwIfAborted();
      } catch (error) {
        clear();
        // Visibility loss may already have consumed the one-shot worker.
        await review.cancel().catch(() => undefined);
        throw error;
      }
      const finishing = review.finish({ ...saved, signature });
      discard(saved.pin);
      discard(saved.code);
      discard(saved.evidence);
      const completed = await finishing;
      if (!completed.ok) throw Error(completed.error);
      keep(completed.submission);
      signal?.throwIfAborted();
      // Ownership transfers to the caller only on a successful completion.
      owned.delete(completed.submission);
      owned.delete(review.tracker);
      return { submission: completed.submission, tracker: review.tracker };
    } finally {
      for (const source of sources) source.removeEventListener("abort", forwardAbort);
      off?.();
      signal?.removeEventListener("abort", clear);
      clear();
    }
  };
}

export function createBallotClient(assets: BallotAssets): BallotClient {
  const { draftThread, publicThread } = assets;
  const draft = snapshot(assets.draft, 16 * mib);
  const publicCore = snapshot(assets.publicCore, 16 * mib);

  // The public worker already validates each report's shape against the
  // request, including reply bounds and refusal syntax.
  async function replay<K extends keyof Reports>(kind: K, input: Evidence): Promise<Reports[K]> {
    const { pin, code, evidence } = input;
    const definition = snapshot(pin, 32);
    const election = snapshot(code, 32);
    const packet =
      kind === "checkPending" || kind === "checkPendingPair" || kind === "verifyReceiptLookup"
        ? evidence
        : snapshot(evidence, 16 * mib);
    const worker = await createFormat2Worker(publicCore, publicThread, { timeoutMs: 120000 });
    try {
      const reply = await worker[kind]("test", definition, election, packet);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(reply);
      if (text.startsWith("refuse ")) throw Error(text.slice(7));
      const report: unknown = JSON.parse(text);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- worker checked these exact bytes with the matching response guard
      return report as Reports[K];
    } finally {
      worker.close();
    }
  }

  async function replaySaved<K extends "checkPending" | "checkPendingPair">(
    kind: K,
    input: Evidence,
    saved: Pending,
    second?: Uint8Array,
    query?: ReceiptQuery,
  ): Promise<Reports[K]> {
    const evidence = pendingEvidence(saved, input.evidence, second, query);
    try {
      return await replay(kind, { pin: input.pin, code: input.code, evidence });
    } finally {
      evidence.fill(0);
    }
  }

  return {
    prepare: prepareCity(draft, draftThread),
    observerContinuity: continuityCheck(() =>
      createFormat2Worker(publicCore, publicThread, { timeoutMs: 120000 }),
    ),
    verifyObserverApproval: approvalCheck(() =>
      createFormat2Worker(publicCore, publicThread, { timeoutMs: 120000 }),
    ),
    assessObserverHistory: observerCheck(() =>
      createFormat2Worker(publicCore, publicThread, { timeoutMs: 120000 }),
    ),
    async checkReissue(input) {
      const checked = await checkReissue(draft, draftThread, input);
      if (!checked.ok) throw Error(checked.error);
      return checked.presentation;
    },
    checkPending(input, saved, query) {
      return replaySaved("checkPending", input, saved, undefined, query);
    },
    checkPendingPair(input, saved, second) {
      return replaySaved("checkPendingPair", input, saved, second);
    },
    async verifyReceiptLookup(input, saved) {
      const packet = receiptEvidence(input.evidence, saved);
      try {
        return await replay("verifyReceiptLookup", { ...input, evidence: packet });
      } finally {
        packet.fill(0);
      }
    },
    async verifyDisposition(input) {
      return replay("verifyDisposition", input);
    },
    async verifyTally(input) {
      return replay("verifyTally", input);
    },
  };
}
