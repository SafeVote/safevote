// Wire the voter-owned terminal to the same voter session as the browser.
// This host has no operation for signing a request chosen by a file or server.
import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, rename, rm, unlink, writeFile } from "node:fs/promises";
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
  fetchObserver?: () => Promise<Uint8Array>;
  file: File;
  expected: string;
  folder: string;
  origin: string;
  prompt(this: void, question: string): Promise<string>;
  show(this: void, line: string): void;
}

async function syncDir(path: string) {
  const directory = await open(path, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

// Publish only complete private evidence. A restart between saving a
// receipt and clearing its retry packet must find exactly the same bytes.
async function evidenceFiles(folder: string, signal: AbortSignal) {
  const initial = await privateFolder(folder);
  const receipt = join(folder, "receipt.json");
  async function checkFolder() {
    const current = await privateFolder(folder);
    signal.throwIfAborted();
    if (initial.dev !== current.dev || initial.ino !== current.ino) throw Error("folder-changed");
  }
  async function save(path: string, bytes: Uint8Array) {
    await checkFolder();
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
    await syncDir(folder);
  }
  return {
    receipt,
    saveReceipt: (bytes: Uint8Array) => save(receipt, bytes),
    async saveDispute(first: Uint8Array, second: Uint8Array, signed: boolean) {
      await checkFolder();
      const stem = "disputed-" + randomUUID();
      const stage = join(folder, "." + stem);
      const target = join(folder, stem);
      const service = stem + ".sva";
      const other = stem + (signed ? ".svj" : ".second.sva");
      const create = { mode: 0o600, flag: "wx", flush: true };
      await mkdir(stage, { mode: 0o700 });
      try {
        await writeFile(join(stage, service), first, create);
        await writeFile(join(stage, other), second, create);
        await syncDir(stage);
        await checkFolder();
        await rename(stage, target);
      } catch (error) {
        await rm(stage, { recursive: true, force: true });
        throw error;
      }
      await syncDir(folder);
      return { first: join(target, service), second: join(target, other), signed };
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
  let dispute: Awaited<ReturnType<typeof files.saveDispute>> | undefined;
  async function compare(action: "compare" | "observer") {
    const signed = action === "observer";
    const code = signed ? await terminal.observerCode() : undefined;
    const fetchObserver = signed ? options.fetchObserver : undefined;
    const limit = signed ? observerLimit : 16 * 1024 * 1024;
    signal.throwIfAborted();
    // The session reports unavailable data and keeps the first finding available.
    let bytes: Uint8Array;
    if (fetchObserver) {
      try {
        bytes = await fetchObserver();
      } catch {
        bytes = new Uint8Array();
      }
    } else {
      const path = signed ? await terminal.observerFile() : await terminal.secondHistory();
      bytes = await readRequestFile(path, limit).catch(() => new Uint8Array());
    }
    signal.throwIfAborted();
    const original = bytes.length <= limit ? Uint8Array.from(bytes) : new Uint8Array();
    const copy = new File([original], signed ? "history.svj" : "history.sva");
    const state = await next(() =>
      code !== undefined ? session.compareObserver(copy, code) : session.compareHistory(copy),
    );
    if (
      state.phase === "conflict" &&
      state.comparison &&
      state.comparison !== "unavailable" &&
      state.comparison.relation === "fork"
    ) {
      const first = session.disputedHistory();
      if (!first || (signed && state.observer !== "recent" && state.observer !== "outside-window"))
        throw Error("missing-fork-evidence");
      dispute = await files.saveDispute(first, original, signed);
    }
    return state;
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
          if (dispute) terminal.savedDispute(dispute.first, dispute.second, dispute.signed);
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
