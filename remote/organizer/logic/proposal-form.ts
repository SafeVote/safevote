import { proposalInput, proposalLabel, type ProposalInput } from "../review-port.ts";
import type { Proposal } from "./review.ts";

export function initialProposal(): Proposal {
  return { title: "", question: "", styles: ["west", "west", "east"] };
}

type Field = "title" | "question" | number;

/** Report fields in form order. A successful submission owns its style list. */
export function validateProposal(input: {
  title: string;
  question: string;
  styles: readonly string[];
}): { ok: true; value: ProposalInput } | { ok: false; errors: readonly Field[] } {
  const title = proposalLabel(input.title);
  const question = proposalLabel(input.question);
  const styles = input.styles;
  const value = proposalInput({ title, question, styles });
  if (value) return { ok: true, value };

  const errors: Field[] = [];
  if (!title) errors.push("title");
  if (!question) errors.push("question");
  for (let i = 0; i < 3; i++) {
    const style = styles[i];
    if (style !== "east" && style !== "west") errors.push(i);
  }
  // A fourth entry is enough to reject an oversized list.
  if (styles.length > 3) errors.push(3);
  return { ok: false, errors };
}
