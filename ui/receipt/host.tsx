import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { createFormat2Worker } from "../../wasm/format2-worker.ts";
import { createSession } from "./session.ts";
import { receiptMessages, type ReceiptMessages } from "../i18n/receipt.ts";
import { View } from "./view.tsx";
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import { localFiles } from "../local-files.ts";
declare const FORMAT2_WASM: string, FORMAT2_THREAD: string;
const app = document.getElementById("app");
if (!app) throw Error("missing-mount");
function translate(locale: string): ReceiptMessages {
  const messages = receiptMessages(locale);
  document.title = messages.t("pageTitle");
  return messages;
}
async function check(
  method: "verifyReceiptLookup" | "verifyAmendedReceipt" | "verifyOpenReceipt",
  pin: Uint8Array,
  code: Uint8Array,
  record: Uint8Array,
  signal: AbortSignal,
) {
  const module = Uint8Array.from(atob(FORMAT2_WASM), (c) => c.charCodeAt(0));
  const worker = await createFormat2Worker(module, FORMAT2_THREAD, {
    signal,
    timeoutMs: 600000,
  });
  try {
    return await worker[method]("test", pin, code, record);
  } finally {
    worker.close();
  }
}

render(() => {
  const [messages, setMessages] = createSignal(translate("en"));
  const { pick, read } = localFiles(openTallyLimit);
  const session = createSession({
    read,
    verify: (pin, code, record, signal, amended) =>
      check(amended ? "verifyAmendedReceipt" : "verifyReceiptLookup", pin, code, record, signal),
    verifyOpen: (pin, code, record, signal) =>
      check("verifyOpenReceipt", pin, code, record, signal),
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
