import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { createBallotClient } from "../../scripts/dev/ballot.ts";
import { onBackground } from "../../wasm/draft-lifecycle.ts";
import { presentDraft, refreshDraft } from "../../wasm/draft-worker.ts";
import { readAssignment } from "./assignment.ts";
import { readHead, castBallot, decode } from "./transport.ts";
import { voterSession, type State } from "./session.ts";
import { Voter } from "./view.tsx";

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
const [state, setState] = createSignal<State>();
const actions = voterSession(
  {
    client,
    async present(input, nextEvidence) {
      const reply = nextEvidence
        ? await refreshDraft(draft, SV_DRAFT_THREAD, { ...input, nextEvidence })
        : await presentDraft(draft, SV_DRAFT_THREAD, input);
      if (!reply.ok) throw Error("presentation");
      return reply.presentation;
    },
    open: readAssignment,
    current: readHead,
    cast: castBallot,
    download(request, name) {
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(request)], { type: "application/octet-stream" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    },
    async digest(bytes) {
      const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
      return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
    },
    async signature(file) {
      if (file.size < 1 || file.size > 4096) throw Error("signature");
      return new Uint8Array(await file.arrayBuffer());
    },
  },
  setState,
);
onBackground(() => actions.reset());
const root = document.getElementById("app");
if (!root) throw Error("missing-root");
function current(): State {
  const value = state();
  if (!value) throw Error("missing-state");
  return value;
}
render(() => <Voter state={current()} actions={actions} />, root);
