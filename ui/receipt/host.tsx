import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { createFormat2Worker } from "../../wasm/format2-worker.ts";
import { createSession } from "./session.ts";
import { receiptMessages, type ReceiptMessages } from "../i18n/receipt.ts";
import { View } from "./view.tsx";
import { localFiles } from "../local-files.ts";
declare const FORMAT2_WASM: string, FORMAT2_THREAD: string;
const app = document.getElementById("app");
if (!app) throw Error("missing-mount");
function translate(locale: string): ReceiptMessages {
  const messages = receiptMessages(locale);
  document.title = messages.t("pageTitle");
  return messages;
}
render(() => {
  const [messages, setMessages] = createSignal(translate("en"));
  const { pick, read } = localFiles();
  const session = createSession({
    read,
    async verify(pin, code, record, signal, amended) {
      const module = Uint8Array.from(atob(FORMAT2_WASM), (c) => c.charCodeAt(0));
      const worker = await createFormat2Worker(module, FORMAT2_THREAD, {
        signal,
        timeoutMs: 600000,
      });
      try {
        return amended
          ? await worker.verifyAmendedReceipt("test", pin, code, record)
          : await worker.verifyReceiptLookup("test", pin, code, record);
      } finally {
        worker.close();
      }
    },
  });
  const [state, setState] = createSignal(session.state());
  onCleanup(session.subscribe((next) => setState(next)));
  const cancel = () => void session.send({ type: "cancel" });
  window.addEventListener("pagehide", cancel);
  onCleanup(() => window.removeEventListener("pagehide", cancel));
  return (
    <View
      messages={messages()}
      selectLanguage={(locale) => setMessages(translate(locale))}
      state={state()}
      pick={pick}
      send={(intent) => void session.send(intent)}
    />
  );
}, app);
