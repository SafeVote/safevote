import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { createFormat2Worker } from "../../wasm/format2-worker.ts";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";
import { sourceOverhead } from "../../clients/typescript/review-response.ts";
import { localFiles } from "../local-files.ts";
import { createSession, type Ports } from "./session.ts";
import { compareMessages, type CompareMessages } from "../i18n/compare.ts";
import { View } from "./view.tsx";

// Build-time constants, covered by the script hash. A picked record supplies only data.
declare const FORMAT2_WASM: string;
declare const FORMAT2_THREAD: string;

const { pick, read } = localFiles(tallyLimit + sourceOverhead);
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
function translate(locale: string): CompareMessages {
  const messages = compareMessages(locale);
  document.title = messages.t("pageTitle");
  return messages;
}
render(() => {
  const [messages, setMessages] = createSignal(translate("en"));
  const session = createSession({ now: () => Math.floor(Date.now() / 1000), read, compare });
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
      send={(intent) => void session.send(intent)}
      pick={pick}
    />
  );
}, app);
