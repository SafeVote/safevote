// The portal receives public display fields and a single consent operation.
// The separate proposal port cannot approve, enroll or sign.
export interface ReviewScope {
  readonly definition: string;
  readonly roll: string;
  readonly code: string;
}
export interface ElectionReview extends ReviewScope {
  readonly title: string;
  readonly question: string;
  readonly registrations: readonly { readonly handle: string; readonly style: "east" | "west" }[];
  readonly approved: boolean;
}
export interface ReviewPort {
  read(): ElectionReview;
  approve(scope: ReviewScope): ElectionReview | undefined;
}
export type ResolveReview = (issuer: string, reference: string) => ReviewPort | undefined;

export interface ProposalInput {
  readonly title: string;
  readonly question: string;
  readonly styles: readonly ("east" | "west")[];
}
export interface ProposalPort {
  propose(input: ProposalInput): Promise<boolean>;
}
export type ResolveProposal = (issuer: string, reference: string) => ProposalPort | undefined;

// One input contract for the editor, HTTP boundary and coordinator. Trim
// user edits before submission, but never silently alter received strings.
export function proposalLabel(value: string): string | null {
  const text = value.trim();
  if (!text || text.length > 256 || /[\p{Cc}\p{Cs}]/u.test(value)) return null;
  return new TextEncoder().encode(text).length <= 256 ? text : null;
}

export function proposalInput(value: unknown): ProposalInput | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 3 ||
    !("title" in value) ||
    !("question" in value) ||
    !("styles" in value)
  )
    return undefined;
  const { title, question, styles } = value;
  if (
    typeof title !== "string" ||
    proposalLabel(title) !== title ||
    typeof question !== "string" ||
    proposalLabel(question) !== question ||
    !Array.isArray(styles) ||
    styles.length !== 3
  )
    return undefined;
  const copy: ("east" | "west")[] = [];
  for (let i = 0; i < 3; i++) {
    const style: unknown = styles[i];
    if (style !== "east" && style !== "west") return undefined;
    copy.push(style);
  }
  return { title, question, styles: copy };
}
