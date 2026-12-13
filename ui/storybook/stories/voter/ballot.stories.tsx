import { createSignal, onCleanup, type JSX } from "solid-js";
import { createJSXDecorator, type Meta, type StoryObj } from "storybook-solidjs-vite";
import { action } from "storybook/actions";
import type { State } from "../../../format2-voter/session.ts";
import { voterMessages } from "../../../i18n/voter.ts";
import { Voter, type VoterActions } from "../../../format2-voter/view.tsx";
import style from "../../../format2-voter/style.css?inline";

// Only the action name enters the story log. Never read a file or record a choice.
function Sample(props: { state: State; locale?: string }): JSX.Element {
  const [messages, setMessages] = createSignal(voterMessages(props.locale));
  const send = action("send");
  const intent = (name: keyof VoterActions) => () => void send(name);
  const actions: VoterActions = {
    open: intent("open"),
    select: intent("select"),
    review: intent("review"),
    edit: intent("edit"),
    prepare: intent("prepare"),
    proceed: intent("proceed"),
    challenge: intent("challenge"),
    request: intent("request"),
    signPasskey: intent("signPasskey"),
    sign: intent("sign"),
    receipt: intent("receipt"),
    saveDisputedHistory: intent("saveDisputedHistory"),
    saveCheckpoints: intent("saveCheckpoints"),
    saveAdmission() {
      send("saveAdmission");
      return 7;
    },
    checkRecording: intent("checkRecording"),
    compareHistory: intent("compareHistory"),
    compareObserver: intent("compareObserver"),
    reviewNotice: intent("reviewNotice"),
    approveNotice: intent("approveNotice"),
    forgetApprovals: intent("forgetApprovals"),
    cancelNotice: intent("cancelNotice"),
    compareWithNotice: intent("compareWithNotice"),
    retry: intent("retry"),
    reset: intent("reset"),
  };
  return (
    <Voter
      messages={messages()}
      selectLanguage={(locale) => setMessages(voterMessages(locale))}
      state={props.state}
      actions={actions}
    />
  );
}

const meta: Meta<typeof Sample> = {
  title: "Voter/Hosted ballot",
  component: Sample,
  parameters: { layout: "fullscreen" },
  decorators: [
    createJSXDecorator((Story) => {
      const sheet = document.createElement("style");
      sheet.textContent = style;
      document.head.append(sheet);
      onCleanup(() => sheet.remove());
      return <Story />;
    }),
  ],
};
export default meta;
type Story = StoryObj<typeof meta>;

const initial: State = {
  phase: "start",
  title: "",
  question: "",
  options: [],
  choice: "unset",
  tracker: "",
  requestDigest: "",
};
const ballot: State = {
  ...initial,
  phase: "choose",
  rules: { known: true, lines: [{ key: "mode", args: [] }] },
  title: "Sample library election",
  question: "Should the library open on Sundays?",
  options: [
    { id: "yes", label: "Yes" },
    { id: "no", label: "No" },
  ],
};
const sample = (state: State): { state: State } => ({ state: structuredClone(state) });

export const Assignment: Story = { args: sample(initial) };
export const AssignmentMismatch: Story = { args: sample({ ...initial, phase: "mismatch" }) };
export const Working: Story = { args: sample({ ...initial, phase: "busy" }) };
export const Unanswered: Story = { args: sample(ballot) };
export const Selected: Story = { args: sample({ ...ballot, choice: "yes" }) };
export const Blank: Story = { args: sample({ ...ballot, choice: null }) };
export const Review: Story = { args: sample({ ...ballot, phase: "review", choice: "no" }) };
export const ReviewBlank: Story = { args: sample({ ...ballot, phase: "review", choice: null }) };
const draft = { ...ballot, tracker: "0123456789abcdef".repeat(4) };
export const Sealed: Story = { args: sample({ ...draft, phase: "sealed", choice: "no" }) };
export const Checked: Story = { args: sample({ ...draft, phase: "checked", choice: "no" }) };
export const DraftMismatch: Story = {
  args: sample({ ...initial, phase: "draft-mismatch", tracker: draft.tracker }),
};
export const Sign: Story = {
  args: sample({ ...initial, phase: "sign", requestDigest: "0123456789abcdef".repeat(4) }),
};
export const Unconfirmed: Story = { args: sample({ ...initial, phase: "retry" }) };
export const AwaitingEntry: Story = {
  args: sample({ ...initial, phase: "retry", recordingCheck: "pending" }),
};
export const DifferentEntry: Story = {
  args: sample({ ...initial, phase: "retry", recordingCheck: "occupied" }),
};
export const RecordUnavailable: Story = {
  args: sample({ ...initial, phase: "retry", recordingCheck: "unavailable", outsideWindow: true }),
};
export const TrackerSeen: Story = {
  args: sample({ ...initial, phase: "conflict", conflict: "seen" }),
};
export const CredentialChanged: Story = {
  args: sample({ ...initial, phase: "conflict", conflict: "changed" }),
};
export const BallotNumberUsed: Story = {
  args: sample({ ...initial, phase: "conflict", conflict: "displaced" }),
};
export const ComparisonUnavailable: Story = {
  args: sample({
    ...initial,
    phase: "retry",
    recordingCheck: "pending",
    comparison: "unavailable",
  }),
};
const notice = {
  identity: "observer@example.test",
  source: "observer-west",
  observerCode: "0123456789abcdef".repeat(4),
};
export const ObserverNotice: Story = {
  args: sample({ ...initial, phase: "notice", notice, observerRevision: 3 }),
};
export const ObserverFile: Story = {
  args: sample({ ...initial, phase: "observer-file", notice, observerRevision: 3 }),
};
export const ObserverUnavailable: Story = {
  args: sample({
    ...initial,
    phase: "retry",
    recordingCheck: "occupied",
    comparison: "unavailable",
    observer: "unavailable",
  }),
};
export const ObserverVerified: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    conflict: "displaced",
    comparison: { relation: "same", firstDifference: null, second: "displaced" },
    observer: "recent",
    observerRevision: 3,
  }),
};
export const ObserverOutsideWindow: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    conflict: "displaced",
    comparison: { relation: "fork", firstDifference: 7, second: "exact" },
    observer: "outside-window",
  }),
};
export const SameEntries: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    conflict: "displaced",
    comparison: { relation: "same", firstDifference: null, second: "displaced" },
  }),
};
export const SecondRecordLonger: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    recordingCheck: "pending",
    comparison: { relation: "first-shorter", firstDifference: null, second: "exact" },
  }),
};
export const FirstRecordLonger: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    conflict: "changed",
    comparison: { relation: "second-shorter", firstDifference: null, second: "unresolved" },
  }),
};
export const Fork: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    conflict: "displaced",
    comparison: { relation: "fork", firstDifference: 7, second: "exact" },
  }),
};
export const PreviousComparisonKept: Story = {
  args: sample({
    ...initial,
    phase: "conflict",
    recordingCheck: "occupied",
    comparison: { relation: "first-shorter", firstDifference: null, second: "seen" },
    comparisonFailed: true,
  }),
};
export const Recorded: Story = {
  args: sample({ ...initial, phase: "recorded", tracker: "7dfac42b".repeat(8) }),
};
export const Error: Story = { args: sample({ ...initial, phase: "error" }) };

// Translated guidance surrounds the same authenticated question and choices.
export const SpanishBallot: Story = {
  args: { ...sample({ ...ballot, choice: "yes" }), locale: "es" },
};
export const VotingPasskey: Story = {
  args: sample({
    ...initial,
    phase: "sign",
    passkey: true,
    requestDigest: "0123456789abcdef".repeat(4),
  }),
};
export const SpanishSigning: Story = {
  args: {
    ...sample({ ...initial, phase: "sign", requestDigest: "0123456789abcdef".repeat(4) }),
    locale: "es",
  },
};
