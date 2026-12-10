// Only server-confirmed review data can become an approval. Retain the
// order the reviewer saw, including the ballot style for every handle.
import {
  proposalLabel,
  proposalSchedule,
  sameSchedule,
  type ElectionReview as Review,
  type ProposalInput,
} from "../review-port.ts";
type Registration = Review["registrations"][number];

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
export interface Proposal extends ProposalInput {
  title: string;
  question: string;
  styles: Registration["style"][];
}
export { proposalLabel };
function label(value: unknown): value is string {
  return typeof value === "string" && proposalLabel(value) === value;
}
function registration(value: unknown): value is Registration {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    "handle" in value &&
    digest(value.handle) &&
    "style" in value &&
    (value.style === "east" || value.style === "west")
  );
}
export function isReviewReply(
  value: unknown,
): value is { review: Review | null; canPropose?: boolean } {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("review" in value))
    return false;
  if ("canPropose" in value && typeof value.canPropose !== "boolean") return false;
  if (Object.keys(value).length !== ("canPropose" in value ? 2 : 1)) return false;
  const { review } = value;
  return (
    review === null ||
    (typeof review === "object" &&
      !Array.isArray(review) &&
      Object.keys(review).length === ("schedule" in review ? 8 : 7) &&
      (!("schedule" in review) || !!proposalSchedule(review.schedule)) &&
      "title" in review &&
      label(review.title) &&
      "question" in review &&
      label(review.question) &&
      "definition" in review &&
      digest(review.definition) &&
      "roll" in review &&
      digest(review.roll) &&
      "code" in review &&
      digest(review.code) &&
      "approved" in review &&
      typeof review.approved === "boolean" &&
      "registrations" in review &&
      Array.isArray(review.registrations) &&
      review.registrations.length === 3 &&
      Array.from(review.registrations).every(registration))
  );
}
export function confirmsReview(before: Review, after: Review | null): after is Review {
  return (
    after !== null &&
    after.approved &&
    before.definition === after.definition &&
    before.roll === after.roll &&
    before.code === after.code &&
    sameSchedule(before.schedule, after.schedule) &&
    before.title === after.title &&
    before.question === after.question &&
    before.registrations.length === after.registrations.length &&
    before.registrations.every(
      ({ handle, style }, i) =>
        handle === after.registrations[i]?.handle && style === after.registrations[i]?.style,
    )
  );
}

export function matchesProposal(before: ProposalInput, after: Review | null): after is Review {
  return (
    after !== null &&
    !after.approved &&
    sameSchedule(before.schedule, after.schedule) &&
    before.title === after.title &&
    before.question === after.question &&
    before.styles.length === after.registrations.length &&
    before.styles.every((style, i) => style === after.registrations[i]?.style)
  );
}
