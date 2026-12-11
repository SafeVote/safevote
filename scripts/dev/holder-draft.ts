// Terminal transport for the same private draft jobs as the browser.
import { Worker } from "node:worker_threads";
import { presentDraft, refreshDraft, type DraftPort } from "../../wasm/draft-worker.ts";
import { snapshot } from "../../wasm/format2-input.ts";
import { prepareCity, type BallotClient, type BallotInput } from "./ballot.ts";

function thread(): DraftPort {
  const worker = new Worker(new URL("./holder-draft-thread.ts", import.meta.url), {
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
  });
  return {
    subscribe(reply, fail) {
      worker.on("message", reply);
      worker.on("messageerror", fail);
      worker.on("error", fail);
      worker.on("exit", fail);
    },
    postMessage: (job, transfer) => worker.postMessage(job, transfer),
    terminate() {
      void worker.terminate();
    },
  };
}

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
          ? await presentDraft(draft, thread, input, options)
          : await refreshDraft(draft, thread, { ...input, nextEvidence }, options);
      if (!shown.ok) throw Error(shown.error);
      return shown.presentation;
    },
    prepare: prepareCity(draft, thread, signal),
  };
}
