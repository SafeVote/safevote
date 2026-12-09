// The names a test finds things by, and the ids the labels and the stylesheet use.
//
// A control that sends an intent carries the type of that intent as its `data-testid`, followed by
// whatever the control fixes: `task.choose/verify`, `ballot.mark/0/2`. A control that sends nothing
// is named for what it does in the view: `field.` is a field, `fold.` a disclosure, `goto.` moves
// to a place on the screen, `pick.` opens the file chooser, `link.` leaves the page and `reveal.`
// shows or hides what a field holds.
import type { Field, Intent, Problem } from "../logic/state.ts";

/** What a control fixes of the intent it sends. What the voter types is not part of a name. */
const fixed = (intent: Intent): readonly (string | number)[] =>
  intent.type === "task.choose"
    ? [intent.task]
    : intent.type === "ballot.mark"
      ? [intent.contest, intent.choice]
      : intent.type === "ballot.edit" && intent.contest !== null
        ? [intent.contest]
        : intent.type === "key.save"
          ? [intent.part]
          : [];

/** The `data-testid` of a control that sends this intent. */
export const testId = (intent: Intent): string => [intent.type, ...fixed(intent)].join("/");

/** The element id of each field. The stylesheet and the labels use them. */
export const fieldIds: Readonly<Record<Field, string>> = {
  code: "pin",
  "key-file": "key",
  passphrase: "pass",
  "receipt-file": "receipt",
  "record-file": "record",
  "new-passphrase": "newpass",
  "repeat-passphrase": "repeat",
};

/** The element id of one contest's group of options. */
export const contestId = (contest: number): string => "race-" + contest;

/** The element id of the field or the contest a problem is reported at. */
export const problemId = (problem: Problem): string =>
  problem.field === "contest" ? contestId(problem.contest) : fieldIds[problem.field];

/** The name of a problem's place, as the end of a `goto.` or a `field.` name. */
export const problemName = (problem: Problem): string =>
  problem.field === "contest" ? "contest/" + problem.contest : problem.field;
