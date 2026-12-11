import type { AmendmentReview, Cell } from "../../clients/typescript/definition-review.ts";
import type { Catalogue, I18n } from "./index.ts";

function label(path: readonly number[]): string {
  if (path[0] === 3) return "amendVersion";
  if (path[0] === 8) {
    if (path[2] === 2) return "amendContestTitle";
    if (path[2] === 9) {
      const fields = [
        "amendOptionId",
        "amendOptionKind",
        "amendCandidates",
        "amendEndorsements",
        "amendOptionLabel",
      ];
      return fields[path[4] ?? -1] ?? "amendOptions";
    }
    return "amendContest";
  }
  if (path[0] === 9) return "amendStyle";
  if (path[0] === 11) return "amendPolicy";
  if (path[0] === 4 && path[1] === 5) return "amendCloses";
  return "amendField";
}

// Quote signed text as data on the terminal as well as in the browser.
// Preserve every code point while preventing control and direction changes.
function display(v: Cell | null, m: I18n<Catalogue>): string {
  if (v === null) return m.t("amendAbsent", {});
  if (typeof v === "object" && "uint" in v) return v.uint;
  if (typeof v === "object" && "hex" in v) return "0x" + v.hex;
  return JSON.stringify(v).replace(
    /[\p{C}\p{Zl}\p{Zp}]/gu,
    (c) => "\\u{" + c.codePointAt(0)?.toString(16) + "}",
  );
}

export function describeAmendments(
  review: AmendmentReview | undefined,
  m: I18n<Catalogue>,
  date: (seconds: string) => string,
): string[] {
  if (!review?.amendments.length) return [];
  const lines = [m.t("amendIntro", { locked: review.lockedVersion })];
  for (const change of review.amendments) {
    lines.push(m.t("amendAt", { version: change.version, position: change.position }));
    for (const [contest, slot, before, after] of change.options) {
      const place = { contest: contest + 1, slot: slot + 1 };
      lines.push(
        before === after && before !== null
          ? m.t("amendSameId", { ...place, id: before })
          : m.t("amendChangedId", {
              ...place,
              before: display(before, m),
              after: display(after, m),
            }),
      );
    }
    for (const [i, path] of change.changed.entries()) {
      const pair = change.values[i];
      if (!pair) throw Error("invalid-definition-response");
      const [before, after] = pair;
      if (
        path.length === 2 &&
        path[0] === 4 &&
        path[1] === 5 &&
        before &&
        typeof before === "object" &&
        "uint" in before &&
        after &&
        typeof after === "object" &&
        "uint" in after
      ) {
        lines.push(m.t("amendDeadline", { before: date(before.uint), after: date(after.uint) }));
        continue;
      }
      lines.push(
        m.t("amendDelta", {
          field: m.t(label(path), {}),
          path: "[" + path.join(",") + "]",
          before: display(pair[0], m),
          after: display(pair[1], m),
        }),
      );
    }
    for (const [contest, effect] of change.effects)
      lines.push(m.t(effect === "count" ? "amendCount" : "amendVoid", { contest }));
    if (!change.effects.length) lines.push(m.t("amendNoEffect", {}));
  }
  for (const c of review.ruleChanges) {
    // The dedicated amendment line gives each previous deadline. The current
    // ordered voting rule below also shows the effective opening and closing.
    if (
      c.before?.length === 3 &&
      c.after?.length === 3 &&
      c.before[0] === "voting" &&
      c.after[0] === "voting" &&
      c.before[1] === c.after[1] &&
      typeof c.before[2] === "string" &&
      typeof c.after[2] === "string"
    )
      continue;
    lines.push(
      m.t("amendRule", {
        position: c.index + 1,
        before: display(c.before, m),
        after: display(c.after, m),
      }),
    );
  }
  return lines;
}
