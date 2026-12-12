// Wire the voter-owned terminal to the same voter session as the browser.
// This host has no operation for signing a request chosen by a file or server.
import { randomUUID } from "node:crypto";
import { link, lstat, open, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TestDevice } from "../../remote/format2/device.ts";
import { connectedSigning } from "../../ui/format2-voter/signing-freshness.ts";
import { readObserver, observerLimit, approvalLimit } from "../../ui/format2-voter/observer.ts";
import { voterSession, type HolderPorts, type State } from "../../ui/format2-voter/session.ts";
import { privateFolder, readRequestFile } from "./file-signer.ts";
import { holderDraft } from "./holder-draft.ts";
import { openHolderAssignment } from "./holder-retry.ts";
import { holderTerminal } from "./holder-terminal.ts";
import { holderTransport } from "./holder-transport.ts";
import { holderVerify } from "./holder-verify.ts";

interface Options {
  signal: AbortSignal;
  device: Pick<TestDevice, "sign"> | undefined;
  // Retained keys already have a retry slot, including on first use.
  existingSlot?: boolean;
  connected?: boolean;
  file: File;
  expected: string;
  folder: string;
  origin: string;
  prompt(this: void, question: string): Promise<string>;
  show(this: void, line: string): void;
}

// Publish only complete private evidence. A restart between saving a
// receipt and clearing its retry packet must find exactly the same bytes.
async function evidenceFiles(folder: string, signal: AbortSignal) {
  const initial = await privateFolder(folder);
  const receipt = join(folder, "receipt.json");
  async function save(path: string, bytes: Uint8Array) {
    const current = await privateFolder(folder);
    signal.throwIfAborted();
    if (initial.dev !== current.dev || initial.ino !== current.ino) throw Error("folder-changed");
    const pending = join(folder, ".receipt-" + randomUUID());
    await writeFile(pending, bytes, { mode: 0o600, flag: "wx", flush: true });
    try {
      // A cancellation during the flush must leave only the saved ballot.
      // Once linked, keep the receipt even if the session stops immediately.
      signal.throwIfAborted();
      try {
        await link(pending, path);
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
        const info = await lstat(path, { bigint: true });
        if (
          !info.isFile() ||
          info.uid !== initial.uid ||
          (info.mode & 0o077n) !== 0n ||
          !(await readRequestFile(path, bytes.length)).equals(bytes)
        )
          throw Error("receipt-conflict", { cause: error });
      }
    } finally {
      await unlink(pending);
    }
    const directory = await open(folder, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  return {
    receipt,
    saveReceipt: (bytes: Uint8Array) => save(receipt, bytes),
    async saveDispute(bytes: Uint8Array) {
      const path = join(folder, "disputed-" + randomUUID() + ".sva");
      await save(path, bytes);
      return path;
    },
  };
}

async function moduleBytes(name: "draft" | "format2") {
  return readRequestFile(
    resolve(import.meta.dirname, "../../build/wasm", name + ".wasm"),
    16 * 1024 * 1024,
  );
}

export class EmptyRecoveryError extends Error {}

export async function runHolderVote(options: Options): Promise<void> {
  const { signal, device, file, expected, folder, origin, prompt, show } = options;
  const service = holderTransport(origin, signal);
  const files = await evidenceFiles(folder, signal);
  const terminal = holderTerminal(prompt, show);
  const verifier = holderVerify(await moduleBytes("format2"));
  // Recovery never loads the draft reactor, creates a key or makes a selection.
  const draft = device ? holderDraft(await moduleBytes("draft"), signal) : undefined;
  const ports: HolderPorts = {
    ...service,
    ...(options.connected && {
      signingPolicy: () =>
        connectedSigning(
          {
            nowSeconds: () => Math.floor(Date.now() / 1000),
            async currentApproval() {
              show(
                "Confirm the current approval with the election office and its independent reviewer. Stop if either copy is unavailable, withdrawn or disputed.",
              );
              if (
                (await prompt(
                  "Type synchronized if you independently confirmed this device clock",
                )) !== "synchronized"
              )
                throw Error("signing-freshness");
              return prompt("Current office-confirmed approval SHA-256");
            },
            async files() {
              const approval = await readRequestFile(
                await prompt("Signed office approval file"),
                approvalLimit,
              );
              const observer = await readRequestFile(
                await prompt("Independent observer history (.svj)"),
                observerLimit,
              );
              return { approval, observer };
            },
          },
          verifier,
        ),
    }),
    observer: readObserver,
    nowSeconds: () => Math.floor(Date.now() / 1000),
    history: async (copy) => new Uint8Array(await copy.arrayBuffer()),
    open: (source, code) =>
      openHolderAssignment(source, code, folder, !!device && !options.existingSlot),
    present: (input, nextEvidence) => {
      if (!draft) throw Error("recovery-only");
      return draft.present(input, nextEvidence);
    },
    client: {
      prepare: (...args) => {
        if (!draft) throw Error("recovery-only");
        return draft.prepare(...args);
      },
      ...verifier,
    },
    holder: {
      sign: device
        ? (statement) => {
            signal.throwIfAborted();
            return device.sign(statement);
          }
        : undefined,
      retryRead: () => terminal.retryRead(),
      saveReceipt: files.saveReceipt,
    },
  };
  let wake: ((state: State) => void) | undefined;
  const session = voterSession(ports, (state) => {
    if (state.phase !== "busy") wake?.(state);
  });
  function next(start: () => void): Promise<State> {
    signal.throwIfAborted();
    return new Promise<State>((done) => {
      wake = done;
      start();
    }).finally(() => {
      wake = undefined;
    });
  }
  async function compare(action: "compare" | "observer") {
    const observer = action === "observer" ? await terminal.observerFiles() : undefined;
    const path = observer ? observer.path : await terminal.secondHistory();
    signal.throwIfAborted();
    // Give the session an empty file on a failed read. Its normal refusal
    // path keeps the first finding available for a corrected file.
    const bytes = await readRequestFile(path, observer ? observerLimit : 16 * 1024 * 1024).catch(
      () => new Uint8Array(),
    );
    const copy = new File([Uint8Array.from(bytes)], observer ? "history.svj" : "history.sva");
    return next(() =>
      observer ? session.compareObserver(copy, observer.code) : session.compareHistory(copy),
    );
  }
  function cancel() {
    session.reset();
  }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    let state = await next(() => session.open(file, expected));
    for (;;) {
      signal.throwIfAborted();
      switch (state.phase) {
        case "choose": {
          if (!state.rules) throw Error("missing-rules");
          const ballot = {
            rules: state.rules,
            title: state.title,
            question: state.question,
            options: state.options,
          };
          const choice = await terminal.choose(ballot);
          signal.throwIfAborted();
          session.select(choice === "skip" ? null : choice);
          session.review();
          if (!(await terminal.approve(ballot, choice))) return terminal.declined();
          state = await next(() => session.prepare());
          if (state.phase === "choose") terminal.refreshed();
          break;
        }
        case "retry": {
          const action = await terminal.retry(state);
          if (action === "stop") return terminal.declined();
          state =
            action === "compare" || action === "observer"
              ? await compare(action)
              : await next(() => (action === "check" ? session.checkRecording() : session.retry()));
          break;
        }
        case "recorded":
          return terminal.receipt(files.receipt);
        case "conflict": {
          const action = await terminal.conflict(state);
          if (action === "compare" || action === "observer") {
            state = await compare(action);
            break;
          }
          const first = session.disputedHistory();
          if (first) terminal.savedDispute(await files.saveDispute(first));
          return;
        }
        case "sealed":
        case "checked":
        case "draft-mismatch":
        case "notice":
        case "observer-file":
        case "busy":
        case "error":
        case "mismatch":
        case "review":
        case "sign":
        case "start":
          if (state.signingFreshness === "stopped")
            show(
              "Signing stopped. Check the current office approval, observer history and trusted clock before starting again.",
            );
          if (state.emptyRecovery) throw new EmptyRecoveryError();
          throw Error("holder-unavailable");
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    session.reset();
  }
}
