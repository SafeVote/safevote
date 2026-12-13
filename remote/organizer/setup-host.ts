import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import type { TestBallotProfile } from "../format2/ballot-profile.ts";
import { initialProposal, validateProposal, type ScheduleDraft } from "./logic/proposal-form.ts";
import { setupSession, isProposalState, proposalModes, type SetupState } from "./logic/setup.ts";
import type { ElectionReview, ProposalInput } from "./review-port.ts";
import { utcSeconds } from "./utc.ts";

const targets = {
  approved: "#review-approved",
  review: "#review-title",
  problem: "#review-problem",
};

export function createSetupHost(options: {
  current: () => boolean;
  reference: () => Promise<string>;
  request: (path: string, body?: unknown) => Promise<unknown>;
  focus: (selector: string) => void;
}): {
  draft: {
    title: string;
    question: string;
    styles: string[];
    schedule?: ScheduleDraft;
    ballotProfile?: TestBallotProfile;
    tally?: "open";
  };
  validate: (input: Parameters<typeof validateProposal>[0]) => ReturnType<typeof validateProposal>;
  data: Accessor<SetupState>;
  submit: (shown: ElectionReview | ProposalInput) => Promise<void>;
} {
  const [data, setData] = createSignal<SetupState>(null);
  let mounted = false;
  const current = () => mounted && options.current();
  const session = setupSession(
    {
      current,
      reference: options.reference,
      read: () => options.request("/manage/review"),
      propose: (input) => options.request("/manage/propose", input),
      approve: (scope) => options.request("/manage/approve", scope),
    },
    (next, focus) => {
      if (!current()) return;
      setData(next);
      if (focus && current()) options.focus(targets[focus]);
    },
  );

  function visibility() {
    if (document.hidden || !current()) session.suspend();
    else void session.load();
  }
  onMount(() => {
    mounted = true;
    document.addEventListener("visibilitychange", visibility);
    onCleanup(() => {
      mounted = false;
      document.removeEventListener("visibilitychange", visibility);
      session.dispose();
    });
    visibility();
  });
  return {
    draft: initialProposal(),
    validate(input) {
      const state = data();
      const modes = isProposalState(state) ? proposalModes(state) : undefined;
      return validateProposal(input, utcSeconds, modes?.mixed, modes?.open);
    },
    data,
    submit: (shown) => session.submit(shown),
  };
}
