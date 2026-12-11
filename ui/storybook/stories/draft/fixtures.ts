// Public examples only. No session, seed, key, signing input or saved record.
import type { Ballot, State } from "../../../draft/session.ts";

const measure = {
  id: "city",
  title: "Corrected measure",
  votesAllowed: 1,
  options: [
    { id: "no", title: "no" },
    { id: "yes", title: "yes" },
  ],
};
const example: Ballot = {
  rules: { known: true, lines: [{ key: "mode", args: [] }] },
  title: "Example",
  styleId: "west",
  revision: "2",
  state: 2,
  contests: [measure],
};
const longer: Ballot = {
  ...example,
  title: "Example community improvement plan",
  contests: [
    measure,
    {
      id: "projects",
      title: "Which two projects should the neighborhood fund first?",
      votesAllowed: 2,
      options: [
        { id: "garden", title: "Community garden" },
        { id: "bridge", title: "An accessible pedestrian bridge across the canal" },
        { id: "park", title: "Playground improvements" },
      ],
    },
  ],
};

const blank: State = {
  status: "opening",
  ballot: null,
  selections: [],
  ready: false,
  updated: false,
  reason: null,
};
const choosing: State = { ...blank, status: "choosing", ballot: example };
const marked: State = { ...choosing, selections: [["city", ["yes"]]], ready: true };
const skipped: State = { ...choosing, selections: [["city", []]], ready: true };
const multiple: State = {
  ...choosing,
  ballot: longer,
  selections: [
    ["city", []],
    ["projects", ["garden", "bridge"]],
  ],
  ready: true,
};

export const samples: Record<
  | "opening"
  | "loading"
  | "choosing"
  | "marked"
  | "skipped"
  | "partial"
  | "multiple"
  | "preparing"
  | "review"
  | "reviewSkipped"
  | "reviewMultiple"
  | "refreshing"
  | "reissued"
  | "corrected"
  | "correctedReview"
  | "refreshError"
  | "retiring"
  | "done"
  | "presentationError"
  | "preparationError"
  | "retirementError",
  State
> = {
  opening: blank,
  loading: { ...blank, status: "loading" },
  choosing,
  marked,
  skipped,
  partial: { ...choosing, ballot: longer, selections: [["projects", ["park"]]] },
  multiple,
  preparing: { ...marked, status: "preparing", ready: false },
  review: { ...marked, status: "review", ready: false },
  reviewSkipped: { ...skipped, status: "review", ready: false },
  reviewMultiple: { ...multiple, status: "review", ready: false },
  refreshing: { ...blank, status: "refreshing" },
  reissued: { ...blank, status: "reissued" },
  corrected: { ...choosing, updated: true },
  correctedReview: { ...marked, status: "review", ready: false, updated: true },
  refreshError: { ...blank, status: "error", reason: "refresh" },
  retiring: { ...blank, status: "retiring" },
  done: { ...blank, status: "done" },
  presentationError: { ...blank, status: "error", reason: "presentation" },
  preparationError: { ...blank, status: "error", reason: "preparation" },
  retirementError: { ...blank, status: "error", reason: "retirement" },
};
