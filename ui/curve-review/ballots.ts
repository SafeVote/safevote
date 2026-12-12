// Synthetic reference layouts from the contest and column budgets in §6.9.
import type { CurveContest } from "./session.ts";

function layout(widths: readonly number[]): readonly CurveContest[] {
  return widths.map((width, index) => ({
    id: "contest-" + String(index + 1).padStart(3, "0"),
    width,
    limit: 1,
  }));
}
export type ReferenceBallot = "typical" | "longest";
export const referenceBallots: Readonly<Record<ReferenceBallot, readonly CurveContest[]>> = {
  typical: layout(Array.from({ length: 28 }, (_, i) => (i < 19 ? 3 : 2))),
  longest: layout(Array.from({ length: 100 }, (_, i) => (i < 10 ? 4 : 3))),
};
