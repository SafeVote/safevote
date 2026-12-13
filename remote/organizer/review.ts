// The composition root supplies the public snapshot produced by Lean review.
// Never build that snapshot from a browser's claim about an election.
import { ballotProfileFields, tallyFields } from "../format2/ballot-profile.ts";
import type { PendingRoll } from "../format2/enrollment.ts";
import type { ApprovalStore } from "./approval-store.ts";
import {
  proposalSchedule,
  sameSchedule,
  reviewScope,
  type ElectionReview,
  type ResolveReview,
  type ReviewScope,
} from "./review-port.ts";

export interface StagedReview {
  readonly resolve: ResolveReview;
  /** Enrollment needs only the pins. The definition digest commits to the schedule. */
  approvedScope(): PendingRoll["scope"];
}
export function stageReview(
  store: ApprovalStore,
  id: string,
  issuer: string,
  reference: string,
  pending: Pick<PendingRoll, "scope" | "proposal">,
): StagedReview {
  const origin = URL.parse(issuer);
  if (
    !origin ||
    origin.origin !== issuer ||
    !(
      origin.protocol === "https:" ||
      (origin.protocol === "http:" && origin.hostname === "localhost")
    )
  )
    throw Error("invalid-issuer");
  const {
    scope: { definition, roll, code },
    proposal,
  } = pending;
  const scope = Object.freeze({ definition, roll, code });
  const { title, question } = proposal;
  const profile = { ...tallyFields(proposal), ...ballotProfileFields(proposal) };
  const schedule = proposalSchedule(proposal.schedule);
  if ("schedule" in proposal && !schedule) throw Error("invalid-proposal");
  const registrations = Object.freeze(
    proposal.registrations.map(({ handle, style }) =>
      Object.freeze({ handle: Buffer.from(handle).toString("hex"), style }),
    ),
  );
  store.stage(id, reference, scope);
  function read(): ElectionReview {
    return Object.freeze({
      title,
      question,
      registrations,
      ...scope,
      ...profile,
      ...(schedule && { schedule }),
      approved: store.approved(id, reference, scope),
    });
  }
  function approve(value: ReviewScope) {
    const expected = reviewScope(value);
    if (
      !expected ||
      !sameSchedule(schedule, expected.schedule) ||
      profile.ballotProfile !== expected.ballotProfile ||
      profile.tally !== expected.tally ||
      expected.definition !== definition ||
      expected.roll !== roll ||
      expected.code !== code
    )
      return undefined;
    store.approve(id, reference, scope);
    return read();
  }
  return {
    resolve(source, account) {
      if (source !== issuer || account !== reference) return undefined;
      return { read, approve };
    },
    approvedScope() {
      if (!store.approved(id, reference, scope)) throw Error("approval-required");
      return scope;
    },
  };
}
