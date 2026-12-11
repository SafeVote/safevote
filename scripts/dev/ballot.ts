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
  type PendingPairReport,
} from "../../ui/format2-voter/pending.ts";
import { observerCheck } from "./observer-check.ts";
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
  verifyTally: TallyReport;
}
export type ObserverRecency = "recent" | "outside-window";
export interface BallotClient {
  assessObserverHistory(
    input: Pick<Evidence, "pin" | "code">,
    packet: Uint8Array,
  ): Promise<ObserverRecency>;
  prepare(
    input: BallotInput,
    choice: "yes" | "no" | null,
    sign: (message: Uint8Array) => Promise<Uint8Array>,
    presentation?: Uint8Array,
  ): Promise<{ submission: Uint8Array; tracker: Uint8Array }>;
  checkReissue(
    input: BallotInput & { nextEvidence: Uint8Array; replacement: Uint8Array },
  ): Promise<Uint8Array>;
  checkPending(input: Evidence, saved: Pending): Promise<Reports["checkPending"]>;
  checkPendingPair(input: Evidence, saved: Pending, second: Uint8Array): Promise<PendingPairReport>;
  verifyDisposition(input: Evidence): Promise<DispositionReport>;
  verifyTally(input: Evidence): Promise<TallyReport>;
}

const mib = 1024 * 1024;

// A caller can change its buffers while a worker starts or a signer awaits a
// gesture. Bind every step to the same bounded snapshot.
function capture({ pin, code, evidence }: Evidence): Evidence {
  return {
    pin: snapshot(pin, 32),
    code: snapshot(code, 32),
    evidence: snapshot(evidence, 16 * mib),
  };
}

/** Both hosts prepare the synthetic city ballot with the same one-shot review. */
export function prepareCity(
  draft: Uint8Array,
  draftThread: DraftSource,
  signal?: AbortSignal,
): BallotClient["prepare"] {
  const options = signal && { signal };
  return async (input, choice, sign, presentation) => {
    if (choice !== null && choice !== "yes" && choice !== "no") throw RangeError("invalid-choice");
    const saved = {
      ...capture(input),
      handle: snapshot(input.handle, 32),
      credential: snapshot(input.credential, mib),
    };
    // Lean checks the digest of the exact bytes displayed before signing.
    let view: Uint8Array;
    if (presentation === undefined) {
      const shown = await presentDraft(draft, draftThread, saved, options);
      if (!shown.ok) throw Error(shown.error);
      view = shown.presentation;
    } else {
      view = snapshot(presentation, 16 * mib);
    }
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const review = await beginSelection(
      draft,
      draftThread,
      {
        ...saved,
        presentation: view,
        seed,
        selections: [["city", choice === null ? [] : [choice]]],
      },
      options,
    ).finally(() => seed.fill(0));
    if (!review.ok) throw Error(review.error);
    let signature: Uint8Array;
    try {
      // An abort can arrive after the worker reply, before this continuation.
      signal?.throwIfAborted();
      signature = await sign(review.signingInput);
      signal?.throwIfAborted();
    } catch (error) {
      // Visibility loss may already have consumed the one-shot worker.
      await review.cancel().catch(() => undefined);
      throw error;
    }
    const completed = await review.finish({ ...saved, signature });
    if (!completed.ok) throw Error(completed.error);
    return { submission: completed.submission, tracker: review.tracker };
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
      kind === "checkPending" || kind === "checkPendingPair"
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
  ): Promise<Reports[K]> {
    const evidence = pendingEvidence(saved, input.evidence, second);
    try {
      return await replay(kind, { pin: input.pin, code: input.code, evidence });
    } finally {
      evidence.fill(0);
    }
  }

  return {
    prepare: prepareCity(draft, draftThread),
    assessObserverHistory: observerCheck(() =>
      createFormat2Worker(publicCore, publicThread, { timeoutMs: 120000 }),
    ),
    async checkReissue(input) {
      const checked = await checkReissue(draft, draftThread, input);
      if (!checked.ok) throw Error(checked.error);
      return checked.presentation;
    },
    checkPending(input, saved) {
      return replaySaved("checkPending", input, saved);
    },
    checkPendingPair(input, saved, second) {
      return replaySaved("checkPendingPair", input, saved, second);
    },
    async verifyDisposition(input) {
      return replay("verifyDisposition", input);
    },
    async verifyTally(input) {
      return replay("verifyTally", input);
    },
  };
}
