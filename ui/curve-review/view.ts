// Plain text rendering and keyboard input for the local practice ballot.
import type { CurveContestState, CurveReviewState } from "./session.ts";

export type BallotName = "demo" | "typical" | "longest";
export type Screen = "contest" | "summary" | "checking" | "verified" | "failed";
export type Intent =
  | { kind: "choose" | "change"; number: number }
  | { kind: "skip" | "back" | "review" | "check" | "cancel" | "exit" | "help" | "invalid" };

export function readIntent(line: string): Intent {
  const input = line.trim().toLowerCase();
  if (/^[1-9][0-9]*$/.test(input)) return { kind: "choose", number: Number(input) };
  const change = /^change\s+([1-9][0-9]*)$/.exec(input);
  if (change) return { kind: "change", number: Number(change[1]) };
  switch (input) {
    case "skip":
    case "back":
    case "review":
    case "check":
    case "cancel":
    case "exit":
    case "help":
      return { kind: input };
    default:
      return { kind: "invalid" };
  }
}

const demoQuestions = [
  { title: "Choose a location for a reading room", options: ["Town hall", "Riverside park"] },
  {
    title: "Choose a project for the library",
    options: ["More seats", "Garden beds", "Bike racks"],
  },
];
const projects = ["Library seating", "Park planting", "Bike racks", "Walking paths"];

function question(ballot: BallotName, contest: CurveContestState) {
  const demo = ballot === "demo" ? demoQuestions[contest.index] : undefined;
  return (
    demo ?? {
      title: `District ${contest.index + 1} community project`,
      options: projects.slice(0, contest.width),
    }
  );
}

function answer(options: readonly string[], marks: readonly number[]) {
  const selected = options.filter((_, i) => marks[i] === 1);
  return selected.length ? selected.join(", ") : "No choice";
}

export const welcome =
  "SafeVote practice ballot\nYour selections and ballot checks stay on this computer.";
export const goodbye = "Practice session ended.";

export function render(
  ballot: BallotName,
  screen: Screen,
  index: number,
  state: CurveReviewState,
  editing: boolean,
): string {
  if (screen === "checking")
    return `Checking your ballot. ${state.verified} of ${state.total} contests checked. Type cancel or exit.`;
  if (screen === "verified")
    return "Your practice ballot passed all checks. Type review to see your answers, change and a contest number to edit (for example, change 2), or exit.";
  if (screen === "failed")
    return "The ballot check could not finish. Type review to see your answers, check to try again, or exit.";
  if (screen === "summary") {
    return [
      "Review your choices",
      ...state.contests.map((c) => {
        const q = question(ballot, c);
        return `${c.index + 1}. ${q.title} — ${answer(q.options, c.marks)}`;
      }),
      "Type check to verify this ballot, change and a contest number to edit (for example, change 2), or exit.",
    ].join("\n");
  }
  const contest = state.contests[index];
  if (!contest) throw Error("Missing contest");
  const { title, options } = question(ballot, contest);
  return [
    `Contest ${index + 1} of ${state.total}. ${title}`,
    ...options.map(
      (option, i) => `${i + 1}. ${option}${contest.marks[i] === 1 ? " (selected)" : ""}`,
    ),
    editing
      ? "Type a choice number or skip to clear your answer. Type back to return to review, or exit."
      : `Type a choice number, skip for no choice, ${index > 0 ? "back for the previous contest, " : ""}review to see all choices, or exit.`,
  ].join("\n");
}

export function invalidInput(screen: Screen): string {
  return screen === "contest"
    ? "Choose a listed number or command. Type help to see this contest again."
    : "Choose a listed command. Type help to see the available commands.";
}
