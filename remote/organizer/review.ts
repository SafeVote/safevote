// The composition root supplies the public snapshot produced by Lean review.
// Never build that snapshot from a browser's claim about an election.
import type { PendingRoll } from "../format2/enrollment.ts";
import type { ApprovalStore } from "./approval-store.ts";
import type { ElectionReview, ResolveReview, ReviewScope } from "./review-port.ts";

export interface StagedReview {
  readonly resolve: ResolveReview;
  /** Only the enrollment coordinator receives this port. */
  approvedScope(): ReviewScope;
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
  const registrations = Object.freeze(
    proposal.registrations.map(({ handle, style }) =>
      Object.freeze({ handle: Buffer.from(handle).toString("hex"), style }),
    ),
  );
  store.stage(id, reference, scope);
  function read(): ElectionReview {
    return {
      title,
      question,
      registrations,
      ...scope,
      approved: store.approved(id, reference, scope),
    };
  }
  function approve(expected: ReviewScope) {
    if (expected.definition !== definition || expected.roll !== roll || expected.code !== code)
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
