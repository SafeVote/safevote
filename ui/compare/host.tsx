import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";
import { createFormat2Worker } from "../../wasm/format2-worker.ts";
import type { Picked } from "../session.ts";
import { createSession, type Ports } from "./session.ts";
import { View } from "./view.tsx";

// Build-time constants, covered by the script hash. A picked record supplies only data.
declare const FORMAT2_WASM: string;
declare const FORMAT2_THREAD: string;

const files = new WeakMap<Picked, File>();
let nextId = 0;
function pick(file: File): Picked {
  const ref = { id: String(++nextId), name: file.name, size: file.size };
  files.set(ref, file);
  return ref;
}

const read: Ports["read"] = (ref, signal) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const file = files.get(ref);
    if (!file || file.size !== ref.size || file.size > tallyLimit) throw Error("invalid-file");
    const reader = new FileReader();
    const cancel = () => reader.abort();
    reader.onloadend = () => {
      signal.removeEventListener("abort", cancel);
      const bytes = reader.result;
      if (signal.aborted) reject(new DOMException("Cancelled", "AbortError"));
      else if (bytes instanceof ArrayBuffer && bytes.byteLength === ref.size)
        resolve(new Uint8Array(bytes));
      else reject(reader.error ?? Error("file-read"));
    };
    reader.readAsArrayBuffer(file);
    signal.addEventListener("abort", cancel, { once: true });
  });

function binary(): Uint8Array {
  const data = atob(FORMAT2_WASM);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes;
}

const compare: Ports["compare"] = async (
  { format, mode, pin, code, policy, left, right },
  signal,
) => {
  signal.throwIfAborted();
  const worker = await createFormat2Worker(binary(), FORMAT2_THREAD, {
    signal,
    timeoutMs: 600_000,
  });
  try {
    if (policy) return await worker.verifyReview(mode, pin, code, policy, left, right);
    const verify =
      format === "SVX1" ? worker.verifyAmendedAgreementReport : worker.verifyAgreementReport;
    return await verify(mode, pin, code, left, right);
  } finally {
    worker.close();
  }
};

const app = document.getElementById("app");
if (!app) throw Error("missing-mount");
render(() => {
  const session = createSession({ now: () => Math.floor(Date.now() / 1000), read, compare });
  const [state, setState] = createSignal(session.state());
  onCleanup(session.subscribe((next) => setState(next)));
  const cancel = () => void session.send({ type: "cancel" });
  window.addEventListener("pagehide", cancel);
  onCleanup(() => window.removeEventListener("pagehide", cancel));
  return <View state={state()} send={(intent) => void session.send(intent)} pick={pick} />;
}, app);
