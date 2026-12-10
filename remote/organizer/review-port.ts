// The portal receives public display fields and a single consent operation.
// The separate proposal port cannot approve, enroll or sign.
import {
  copySchedule as proposalSchedule,
  type TestSchedule as ProposalSchedule,
} from "../format2/schedule.ts";
export { proposalSchedule, type ProposalSchedule };

export interface ReviewScope {
  readonly schedule?: ProposalSchedule;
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
  readonly schedule?: ProposalSchedule;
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

export function sameSchedule(
  a: ProposalSchedule | undefined,
  b: ProposalSchedule | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.opens === b.opens &&
    a.closes === b.closes &&
    a.publicUntil === b.publicUntil &&
    a.archiveUntil === b.archiveUntil
  );
}

// Only omission means manual mode. Unknown fields must not silently turn a
// misspelled schedule into a request for a manual rehearsal.
function fields(
  value: object,
  required: readonly string[],
): { readonly schedule?: ProposalSchedule } | undefined {
  if (
    Array.isArray(value) ||
    Reflect.ownKeys(value).length !== required.length + Number("schedule" in value) ||
    !required.every((key) => Object.hasOwn(value, key))
  )
    return undefined;
  if (!("schedule" in value)) return {};
  const schedule = proposalSchedule(value.schedule);
  return schedule && Object.hasOwn(value, "schedule") ? { schedule } : undefined;
}

function pin(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function reviewScope(value: unknown): ReviewScope | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("definition" in value) ||
    !("roll" in value) ||
    !("code" in value)
  )
    return undefined;
  const { definition, roll, code } = value;
  const extra = fields(value, ["definition", "roll", "code"]);
  if (!extra || !pin(definition) || !pin(roll) || !pin(code)) return undefined;
  return Object.freeze({ definition, roll, code, ...extra });
}

export function proposalInput(value: unknown): ProposalInput | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("title" in value) ||
    !("question" in value) ||
    !("styles" in value)
  )
    return undefined;
  const extra = fields(value, ["title", "question", "styles"]);
  if (!extra) return undefined;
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
  return Object.freeze({ title, question, styles: Object.freeze(copy), ...extra });
}
