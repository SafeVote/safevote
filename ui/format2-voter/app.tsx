import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { createBallotClient } from "../../scripts/dev/ballot.ts";
import { onBackground } from "../../wasm/draft-lifecycle.ts";
import { presentDraft, refreshDraft } from "../../wasm/draft-worker.ts";
import { connectedSigning } from "./signing-freshness.ts";
import { signVotingPasskey } from "./passkey.ts";
import { officeChecks, type OfficeCheck } from "./office-check.ts";
import { readNotice, readObserver } from "./observer.ts";
import { browserApprovals } from "./approval-storage.ts";
import { readAssignment } from "./assignment.ts";
import { readHead, castBallot, decode } from "./transport.ts";
import { voterSession, type State } from "./session.ts";
import { voterMessages, type VoterMessages } from "../i18n/voter.ts";
import { Voter, type VoterActions } from "./view.tsx";

declare const SV_DRAFT_CORE: string,
  SV_PUBLIC_CORE: string,
  SV_DRAFT_THREAD: string,
  SV_PUBLIC_THREAD: string;
const draft = decode(SV_DRAFT_CORE, 16 * 1024 * 1024);
const client = createBallotClient({
  draft,
  draftThread: SV_DRAFT_THREAD,
  publicCore: decode(SV_PUBLIC_CORE, 16 * 1024 * 1024),
  publicThread: SV_PUBLIC_THREAD,
});
const [connected, setConnected] = createSignal(false);
const [prompt, setPrompt] = createSignal<OfficeCheck>();
const office = officeChecks(setPrompt);
const [state, setState] = createSignal<State>();
// Keep the URL only while the browser picks up the local file.
function download(request: Uint8Array, name: string) {
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(request)], { type: "application/octet-stream" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  const revoke = () => URL.revokeObjectURL(url);
  const timer = setTimeout(revoke, 30000);
  return () => {
    clearTimeout(timer);
    revoke();
  };
}

const { admission, disputedHistory, ...session } = voterSession(
  {
    client,
    draftCheck: true,
    signingPolicy: () => (connected() ? connectedSigning(office.start(), client) : undefined),
    async present(input, nextEvidence) {
      const reply = nextEvidence
        ? await refreshDraft(draft, SV_DRAFT_THREAD, { ...input, nextEvidence })
        : await presentDraft(draft, SV_DRAFT_THREAD, input);
      if (!reply.ok) throw Error("presentation");
      return reply.presentation;
    },
    open: readAssignment,
    observer: readObserver,
    notice: readNotice,
    approvals: browserApprovals,
    nowSeconds: () => Math.floor(Date.now() / 1000),
    current: readHead,
    cast: castBallot,
    download,
    passkey: signVotingPasskey,
    async digest(bytes) {
      const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
      return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
    },
    async history(file) {
      if (!file.size || file.size > 16 * 1024 * 1024) throw Error("history");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length !== file.size) throw Error("history");
      return bytes;
    },
    async signature(file) {
      if (file.size < 1 || file.size > 4096) throw Error("signature");
      return new Uint8Array(await file.arrayBuffer());
    },
  },
  setState,
);
let clearDownload: (() => void) | undefined;
const actions: VoterActions = {
  ...session,
  saveDisputedHistory() {
    const copy = disputedHistory();
    if (!copy) return;
    clearDownload?.();
    clearDownload = download(copy, "disputed-history.sva");
  },
  saveAdmission() {
    const copy = admission();
    if (!copy) return undefined;
    clearDownload?.();
    clearDownload = download(copy.evidence, "witnessed-admission.sva");
    return copy.position;
  },
  reset() {
    clearDownload?.();
    clearDownload = undefined;
    office.reset();
    session.reset();
  },
};
onBackground(() => actions.reset());
const root = document.getElementById("app");
if (!root) throw Error("missing-root");
function current(): State {
  const value = state();
  if (!value) throw Error("missing-state");
  return value;
}
function translate(locale: string): VoterMessages {
  const messages = voterMessages(locale);
  document.title = messages.t("pageTitle");
  return messages;
}
render(() => {
  const [messages, setMessages] = createSignal(translate("en"));
  return (
    <Voter
      messages={messages()}
      selectLanguage={(locale) => setMessages(translate(locale))}
      office={{ enabled: connected(), select: setConnected, prompt: prompt() }}
      state={current()}
      actions={actions}
    />
  );
}, root);
