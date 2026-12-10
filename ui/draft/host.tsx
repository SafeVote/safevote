import { createSignal, onCleanup } from "solid-js";
import { render } from "solid-js/web";
import { onBackground } from "../../wasm/draft-lifecycle.ts";
import {
  beginSelection,
  checkReissue,
  presentDraft,
  refreshDraft,
  type PresentationInput,
} from "../../wasm/draft-worker.ts";
import { createSession, type Ports } from "./session.ts";
import { DraftView } from "./view.tsx";

declare const FORMAT2_WASM: string;
declare const FORMAT2_THREAD: string;
declare const AMEND_HANDLE: string;
declare const AMEND_CREDENTIAL: string;
declare const AMEND_EVIDENCE: string;
declare const AMEND_NEXT: string;
declare const KEY_PIN: string;
declare const KEY_CODE: string;
declare const KEY_HANDLE: string;
declare const KEY_OLDCREDENTIAL: string;
declare const KEY_NEWCREDENTIAL: string;
declare const KEY_EVIDENCE: string;
declare const KEY_NEXTEVIDENCE: string;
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
const standard = {
  pin: decode(SAMPLE_PIN),
  code: decode(SAMPLE_CODE),
  handle: decode(SAMPLE_HANDLE),
  credential: decode(SAMPLE_CREDENTIAL),
  evidence: decode(SAMPLE_EVIDENCE),
};
const amendment = {
  ...standard,
  handle: decode(AMEND_HANDLE),
  credential: decode(AMEND_CREDENTIAL),
  evidence: decode(AMEND_EVIDENCE),
};
const reissue = {
  pin: decode(KEY_PIN),
  code: decode(KEY_CODE),
  handle: decode(KEY_HANDLE),
  credential: decode(KEY_OLDCREDENTIAL),
  evidence: decode(KEY_EVIDENCE),
};
const replacement = {
  ...reissue,
  credential: decode(KEY_NEWCREDENTIAL),
  evidence: decode(KEY_NEXTEVIDENCE),
};
const exercises = {
  standard: { account: standard, nextEvidence: standard.evidence },
  amendment: { account: amendment, nextEvidence: decode(AMEND_NEXT) },
  reissue: { account: reissue, nextEvidence: replacement.evidence },
  replacement: { account: replacement, nextEvidence: replacement.evidence },
};
let confirmedView: Uint8Array | undefined;
function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}
// Only public fixture data lives here. The next packet is supplied locally
// so this exercises continuity without assuming a live freshness service.
let current:
  | {
      account: PresentationInput;
      presentation: Uint8Array;
      nextEvidence: Uint8Array;
    }
  | undefined;
function displayed(bytes: Uint8Array) {
  if (!current || !same(current.presentation, bytes)) throw Error("presentation");
  return current;
}
const ports: Ports = {
  async present(signal, scenario) {
    current = undefined;
    const { account, nextEvidence } = exercises[scenario];
    const required = confirmedView;
    confirmedView = undefined;
    if (scenario === "replacement" && !required) throw Error("missing-reissue");
    const shown = await presentDraft(binary, FORMAT2_THREAD, account, { signal });
    signal.throwIfAborted();
    if (!shown.ok || (required && !same(required, shown.presentation))) throw Error("presentation");
    current = { account, nextEvidence, presentation: shown.presentation.slice() };
    return shown.presentation;
  },
  async refresh(presentation, signal) {
    const { account, nextEvidence } = displayed(presentation);
    if (account === reissue) {
      const checked = await checkReissue(
        binary,
        FORMAT2_THREAD,
        {
          ...account,
          nextEvidence,
          replacement: replacement.credential,
        },
        { signal },
      );
      signal.throwIfAborted();
      if (!checked.ok) throw Error("reissue");
      current = undefined;
      confirmedView = checked.presentation.slice();
      return "reissued";
    }
    const shown = await refreshDraft(
      binary,
      FORMAT2_THREAD,
      { ...account, nextEvidence },
      { signal },
    );
    signal.throwIfAborted();
    if (!shown.ok) throw Error("refresh");
    current = {
      account: { ...account, evidence: nextEvidence },
      nextEvidence,
      presentation: shown.presentation.slice(),
    };
    return shown.presentation;
  },
  async prepare(presentation, selections, signal) {
    signal.throwIfAborted();
    const { account } = displayed(presentation);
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
  onCleanup(
    session.subscribe((next) => {
      if (["opening", "done", "error"].includes(next.status)) {
        current = undefined;
        confirmedView = undefined;
      }
      setState(next);
    }),
  );
  const clear = () => void session.send({ type: "background" });
  onCleanup(onBackground(clear));
  onCleanup(clear);
  return <DraftView state={state()} send={(intent) => void session.send(intent)} />;
}, app);
