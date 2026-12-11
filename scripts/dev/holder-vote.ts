// Wire the voter-owned terminal to the same voter session as the browser.
// This host has no operation for signing a request chosen by a file or server.
import { randomUUID } from "node:crypto";
import { link, lstat, open, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TestDevice } from "../../remote/format2/device.ts";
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
  file: File;
  expected: string;
  folder: string;
  origin: string;
  prompt(this: void, question: string): Promise<string>;
  show(this: void, line: string): void;
}

// Publish a complete private receipt before the session clears the retry
// packet. A restart between those operations must find exactly the same bytes.
async function receiptFile(folder: string, signal: AbortSignal) {
  const initial = await privateFolder(folder);
  const path = join(folder, "receipt.json");
  async function save(bytes: Uint8Array) {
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
          !(await readRequestFile(path, 4096)).equals(bytes)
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
  return { path, save };
}

async function moduleBytes(name: "draft" | "format2") {
  return readRequestFile(
    resolve(import.meta.dirname, "../../build/wasm", name + ".wasm"),
    16 * 1024 * 1024,
  );
}

export async function runHolderVote(options: Options): Promise<void> {
  const { signal, device, file, expected, folder, origin, prompt, show } = options;
  const service = holderTransport(origin, signal);
  const receipt = await receiptFile(folder, signal);
  const terminal = holderTerminal(prompt, show);
  const verifier = holderVerify(await moduleBytes("format2"));
  // Recovery never loads the draft reactor, creates a key or makes a selection.
  const draft = device ? holderDraft(await moduleBytes("draft"), signal) : undefined;
  const ports: HolderPorts = {
    ...service,
    open: (source, code) => openHolderAssignment(source, code, folder, !!device),
    present: (input, nextEvidence) => {
      if (!draft) throw Error("recovery-only");
      return draft.present(input, nextEvidence);
    },
    client: {
      prepare: (...args) => {
        if (!draft) throw Error("recovery-only");
        return draft.prepare(...args);
      },
      checkPending: (...args) => verifier.checkPending(...args),
    },
    holder: {
      sign: device
        ? (statement) => {
            signal.throwIfAborted();
            return device.sign(statement);
          }
        : undefined,
      retryRead: () => terminal.retryRead(),
      saveReceipt: receipt.save,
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
          const ballot = { title: state.title, question: state.question, options: state.options };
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
          state = await next(() =>
            action === "check" ? session.checkRecording() : session.retry(),
          );
          break;
        }
        case "recorded":
          return terminal.receipt(receipt.path);
        case "conflict":
          return terminal.conflict();
        case "busy":
        case "error":
        case "mismatch":
        case "review":
        case "sign":
        case "start":
          throw Error("holder-unavailable");
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    session.reset();
  }
}
