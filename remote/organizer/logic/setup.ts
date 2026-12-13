// One dashboard owns one account. A hidden or superseded panel cannot
// approve a review, publish a late reply or automatically replay a write.
import {
  proposalInput,
  proposalSchedule,
  sameSchedule,
  type ElectionReview,
  type ProposalInput,
  type ReviewScope,
} from "../review-port.ts";
import { confirmsReview, isReviewReply, matchesProposal } from "./review.ts";

type Problem =
  | "unassigned"
  | "unavailable"
  | "stale"
  | "forbidden"
  | "signin"
  | "unconfirmed"
  | "proposalFailed";
const modes = {
  propose: { mixed: false, open: false },
  proposeMixed: { mixed: true, open: false },
  proposeOpen: { mixed: false, open: true },
  proposeMixedOrOpen: { mixed: true, open: true },
} as const;
type ProposalState = keyof typeof modes;
export type SetupState = ElectionReview | ProposalState | Problem | null;
export function isProposalState(state: SetupState): state is ProposalState {
  return typeof state === "string" && Object.hasOwn(modes, state);
}
export function proposalModes(state: ProposalState): { mixed: boolean; open: boolean } {
  return { ...modes[state] };
}
export type SetupFocus = "approved" | "review" | "problem";
export interface SetupPorts {
  current(): boolean;
  reference(): Promise<string>;
  read(): Promise<unknown>;
  propose(input: ProposalInput): Promise<unknown>;
  approve(scope: ReviewScope): Promise<unknown>;
}
export interface SetupSession {
  load(): Promise<void>;
  suspend(): void;
  dispose(): void;
  submit(shown: ElectionReview | ProposalInput): Promise<void>;
}

function problem(error: unknown, fallback: Problem): Problem {
  switch (error instanceof Error ? error.message : "") {
    case "sign-in-required":
    case "fresh-sign-in-required":
      return "signin";
    case "review-forbidden":
      return "forbidden";
    case "stale-review":
      return "stale";
    default:
      return fallback;
  }
}

// Hold the exact public fields shown to the reviewer, independent of both
// the transport's reply and any later changes to the proposal editor.
function snapshot(value: unknown) {
  if (!isReviewReply(value)) throw Error("invalid-response");
  if (value.review === null)
    return {
      review: null,
      canPropose: value.canPropose,
      allowMixedTest: value.allowMixedTest,
      allowOpenTally: value.allowOpenTally,
    };
  const { title, question, definition, roll, code, ballotProfile, tally, approved, registrations } =
    value.review;
  const schedule = proposalSchedule(value.review.schedule);
  // UTC dates outside the browser's Date range cannot be reviewed exactly.
  if (
    "schedule" in value.review &&
    (!schedule || Object.values(schedule).some((seconds) => seconds > 8_640_000_000_000))
  )
    throw Error("invalid-response");
  const rows = Array.from(registrations, ({ handle, style }) => Object.freeze({ handle, style }));
  return {
    review: Object.freeze({
      title,
      question,
      definition,
      roll,
      code,
      approved,
      ...(ballotProfile && { ballotProfile }),
      ...(tally && { tally }),
      ...(schedule && { schedule }),
      registrations: Object.freeze(rows),
    }),
  };
}

function scopeOf({
  definition,
  roll,
  code,
  schedule,
  ballotProfile,
  tally,
}: ElectionReview): ReviewScope {
  return {
    definition,
    roll,
    code,
    ...(schedule && { schedule }),
    ...(ballotProfile && { ballotProfile }),
    ...(tally && { tally }),
  };
}

export function setupSession(
  ports: SetupPorts,
  show: (state: SetupState, focus?: SetupFocus) => void,
): SetupSession {
  let state: SetupState = null;
  let account: string | undefined;
  let previous: ReviewScope | undefined;
  let generation = 0;
  let disposed = false;
  let writing = false;
  const current = (mine: number) => !disposed && mine === generation && ports.current();

  function display(next: SetupState, focus?: SetupFocus) {
    if (next && typeof next === "object") {
      // A saved review binds its times, ballot credentials and count method across reloads.
      if (
        previous &&
        previous.definition === next.definition &&
        previous.roll === next.roll &&
        previous.code === next.code &&
        (previous.ballotProfile !== next.ballotProfile ||
          previous.tally !== next.tally ||
          !sameSchedule(previous.schedule, next.schedule))
      )
        throw Error("stale-review");
      previous = scopeOf(next);
    }
    state = next;
    show(next, focus);
  }
  async function reference() {
    const actor = await ports.reference();
    if (typeof actor !== "string" || !actor || (account !== undefined && account !== actor))
      throw Error("review-forbidden");
    return actor;
  }
  async function load() {
    if (!current(generation)) return;
    const mine = ++generation;
    display(null);
    try {
      const before = await reference();
      if (!current(mine)) return;
      const { review, canPropose, allowMixedTest, allowOpenTally } = snapshot(await ports.read());
      if (!current(mine)) return;
      if ((await reference()) !== before) throw Error("review-forbidden");
      if (!current(mine)) return;
      account = before;
      if (review) display(review);
      else if (!canPropose) display("unassigned");
      else if (allowOpenTally) display(allowMixedTest ? "proposeMixedOrOpen" : "proposeOpen");
      else display(allowMixedTest ? "proposeMixed" : "propose");
    } catch (error) {
      if (current(mine) && !(error instanceof Error && error.message === "not-found"))
        display(problem(error, "unavailable"));
    }
  }
  async function submit(shown: ElectionReview | ProposalInput) {
    if (writing || !current(generation)) return;
    const approval = "registrations" in shown;
    if (approval ? shown.approved || state !== shown : !isProposalState(state)) return;
    const mine = ++generation;
    writing = true;
    try {
      const input = approval ? shown : proposalInput(shown);
      if (
        !input ||
        (!approval &&
          (!isProposalState(state) ||
            (input.ballotProfile && !modes[state].mixed) ||
            (input.tally && !modes[state].open)))
      )
        throw Error("invalid-proposal");
      await reference();
      if (!current(mine)) return;
      const reply =
        "registrations" in input
          ? await ports.approve(scopeOf(input))
          : await ports.propose(structuredClone(input));
      if (!current(mine)) return;
      const { review } = snapshot(reply);
      if (
        "registrations" in input ? !confirmsReview(input, review) : !matchesProposal(input, review)
      )
        throw Error("stale-review");
      await reference();
      if (!current(mine)) return;
      display(review, approval ? "approved" : "review");
    } catch (error) {
      if (current(mine))
        display(problem(error, approval ? "unconfirmed" : "proposalFailed"), "problem");
    } finally {
      writing = false;
    }
  }
  return {
    load,
    submit,
    suspend() {
      if (disposed) return;
      generation++;
      display(null);
    },
    dispose() {
      disposed = true;
      generation++;
      account = undefined;
      previous = undefined;
      state = null;
    },
  };
}
