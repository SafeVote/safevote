// Terminal transport for the same private draft jobs as the browser.
import { nodeDraftThread } from "./node-draft-thread.ts";
import { presentDraft, refreshDraft } from "../../wasm/draft-worker.ts";
import { snapshot } from "../../wasm/format2-input.ts";
import { prepareCity, type BallotClient, type BallotInput } from "./ballot.ts";

export interface HolderDraft {
  present(input: BallotInput, nextEvidence?: Uint8Array): Promise<Uint8Array>;
  prepare: BallotClient["prepare"];
}

/** Caller supplies trusted module bytes and independently retained pins. */
export function holderDraft(binary: Uint8Array, signal?: AbortSignal): HolderDraft {
  const draft = snapshot(binary, 16 * 1024 * 1024);
  const options = signal && { signal };
  return {
    async present(input, nextEvidence) {
      const shown =
        nextEvidence === undefined
          ? await presentDraft(draft, nodeDraftThread, input, options)
          : await refreshDraft(draft, nodeDraftThread, { ...input, nextEvidence }, options);
      if (!shown.ok) throw Error(shown.error);
      return shown.presentation;
    },
    prepare: prepareCity(draft, nodeDraftThread, signal),
  };
}
