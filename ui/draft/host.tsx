import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { onBackground } from "../../wasm/draft-lifecycle.ts";
import { beginSelection, presentDraft } from "../../wasm/draft-worker.ts";
import { createSession, type Ports } from "./session.ts";
import { DraftView } from "./view.tsx";

declare const FORMAT2_WASM: string;
declare const FORMAT2_THREAD: string;
declare const SAMPLE_PIN: string;
declare const SAMPLE_CODE: string;
declare const SAMPLE_HANDLE: string;
declare const SAMPLE_CREDENTIAL: string;
declare const SAMPLE_EVIDENCE: string;

function decode(text: string) {
  const decoded = atob(text);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}
const binary = decode(FORMAT2_WASM);
const account = {
  pin: decode(SAMPLE_PIN),
  code: decode(SAMPLE_CODE),
  handle: decode(SAMPLE_HANDLE),
  credential: decode(SAMPLE_CREDENTIAL),
  evidence: decode(SAMPLE_EVIDENCE),
};
const ports: Ports = {
  async present(signal) {
    const shown = await presentDraft(binary, FORMAT2_THREAD, account, { signal });
    if (!shown.ok) throw Error("presentation");
    return shown.presentation;
  },
  async prepare(presentation, selections, signal) {
    signal.throwIfAborted();
    const seed = crypto.getRandomValues(new Uint8Array(32));
    try {
      const pending = beginSelection(
        binary,
        FORMAT2_THREAD,
        { ...account, presentation, selections, seed },
        { signal },
      );
      // The bridge takes an owned snapshot synchronously.
      seed.fill(0);
      const review = await pending;
      if (!review.ok) throw Error("prepare");
      // This host has no signing or submission port. Only retirement is exposed.
      return { cancel: () => review.cancel() };
    } finally {
      seed.fill(0);
    }
  },
};
const app = document.getElementById("app");
if (!app) throw Error("missing-mount");
render(() => {
  const session = createSession(ports);
  const [state, setState] = createSignal(session.state());
  onCleanup(session.subscribe((next) => setState(next)));
  const clear = () => void session.send({ type: "background" });
  onCleanup(onBackground(clear));
  onCleanup(clear);
  return <DraftView state={state()} send={(intent) => void session.send(intent)} />;
}, app);
