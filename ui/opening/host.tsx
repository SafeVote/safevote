import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { createFormat2Worker } from "../../wasm/format2-worker.ts";
import { localFiles } from "../local-files.ts";
import { createSession } from "./session.ts";
import { View } from "./view.tsx";

declare const FORMAT2_WASM: string, FORMAT2_THREAD: string;

// Keep the checker open when a file is dropped outside the native picker.
function preventNavigation(event: DragEvent) {
  const input = event.target;
  if (
    input instanceof HTMLInputElement &&
    input.type === "file" &&
    !input.disabled &&
    (event.type === "dragover" || event.dataTransfer?.files.length === 1)
  )
    return;
  event.preventDefault();
}

const app = document.getElementById("app");
if (!app) throw Error("missing-mount");
render(() => {
  const { pick, read } = localFiles();
  const session = createSession({
    read,
    async verify(mode, pin, code, record, signal) {
      signal.throwIfAborted();
      const binary = atob(FORMAT2_WASM);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
      const worker = await createFormat2Worker(bytes, FORMAT2_THREAD, {
        signal,
        timeoutMs: 600_000,
      });
      try {
        return await worker.verifyOpening(mode, pin, code, record);
      } finally {
        worker.close();
      }
    },
  });
  const [state, setState] = createSignal(session.state());
  const unsubscribe = session.subscribe((next) => setState(next));
  const cancel = () => void session.send({ type: "cancel" });
  window.addEventListener("pagehide", cancel);
  window.addEventListener("dragover", preventNavigation);
  window.addEventListener("drop", preventNavigation);
  onCleanup(() => {
    window.removeEventListener("pagehide", cancel);
    window.removeEventListener("dragover", preventNavigation);
    window.removeEventListener("drop", preventNavigation);
    unsubscribe();
    cancel();
  });
  return <View state={state()} pick={pick} send={(intent) => void session.send(intent)} />;
}, app);
