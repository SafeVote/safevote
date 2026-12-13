import {
  proposalInput,
  proposalLabel,
  type ProposalInput,
  type ProposalSchedule,
} from "../review-port.ts";
import type { Proposal } from "./review.ts";
import {
  ballotProfileFields,
  tallyFields,
  type TestBallotProfile,
} from "../../format2/ballot-profile.ts";

export type TimeField = keyof ProposalSchedule;
export const timeFields: readonly TimeField[] = ["opens", "closes", "publicUntil", "archiveUntil"];
export type ScheduleDraft = Record<TimeField, string>;
export function initialProposal(): Omit<Proposal, "schedule" | "ballotProfile" | "tally"> & {
  schedule?: ScheduleDraft;
  ballotProfile?: TestBallotProfile;
  tally?: "open";
} {
  return { title: "", question: "", styles: ["west", "west", "east"] };
}

type Field = "title" | "question" | "ballotProfile" | "tally" | TimeField | number;

/** Report fields in form order. Only omission requests manual timing.
 * The calendar port converts exact UTC text. Lean checks the signed order. */
export function validateProposal(
  input: {
    title: string;
    question: string;
    styles: readonly string[];
    schedule?: unknown;
    ballotProfile?: unknown;
    tally?: unknown;
  },
  utc?: (text: string) => number | undefined,
  allowMixedTest = false,
  allowOpenTally = false,
): { ok: true; value: ProposalInput } | { ok: false; errors: readonly Field[] } {
  const title = proposalLabel(input.title);
  const question = proposalLabel(input.question);
  const styles = input.styles;
  const errors: Field[] = [];
  if (!title) errors.push("title");
  if (!question) errors.push("question");
  for (let i = 0; i < 3; i++) {
    const style = styles[i];
    if (style !== "east" && style !== "west") errors.push(i);
  }
  if (styles.length > 3) errors.push(3);
  let profile: { readonly ballotProfile?: TestBallotProfile } = {};
  if ("ballotProfile" in input) {
    try {
      profile = ballotProfileFields(input);
      if (!allowMixedTest) errors.push("ballotProfile");
    } catch {
      errors.push("ballotProfile");
    }
  }
  let count: { readonly tally?: "open" } = {};
  if ("tally" in input) {
    try {
      count = tallyFields(input);
      if (!allowOpenTally) errors.push("tally");
    } catch {
      errors.push("tally");
    }
  }
  const schedule: Partial<Record<TimeField, number>> = {};
  if ("schedule" in input) {
    const fields = input.schedule;
    for (const key of timeFields) {
      const text: unknown =
        fields && typeof fields === "object" && Object.hasOwn(fields, key)
          ? Reflect.get(fields, key)
          : undefined;
      const seconds =
        typeof text === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(text)
          ? utc?.(text)
          : undefined;
      if (seconds === undefined || !Number.isSafeInteger(seconds) || seconds < 0) errors.push(key);
      else schedule[key] = seconds;
    }
  }
  if (errors.length) return { ok: false, errors };
  const value = proposalInput({
    title,
    question,
    styles,
    ...profile,
    ...count,
    ...("schedule" in input && { schedule }),
  });
  if (!value) throw Error("invalid-proposal");
  return { ok: true, value };
}
