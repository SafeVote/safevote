// Bind the single pending rehearsal to one authenticated organizer. The
// portal sees two narrow operations and cannot obtain the pending devices.
import type { ProposalSlot } from "../format2/proposal.ts";
import type { ApprovalStore } from "./approval-store.ts";
import { permitsOpenTally, type ResolveProposal, type ResolveReview } from "./review-port.ts";
import { stageReview, type StagedReview } from "./review.ts";

export interface ProposalBinding {
  readonly review: ResolveReview;
  readonly propose: ResolveProposal;
  readonly approvedScope: StagedReview["approvedScope"];
}

export function bindProposal(
  slot: ProposalSlot,
  store: ApprovalStore,
  id: string,
  issuer: string,
  reference: string,
): ProposalBinding {
  const grant = slot.resolve(issuer, reference);
  if (!grant) throw Error("invalid-assignment");
  function stage(): StagedReview | undefined {
    const pending = slot.pending();
    return pending && stageReview(store, id, issuer, reference, pending);
  }
  // When the portal restarts the enrollment coordinator must retain the
  // original proposal. A different binding fails even with the same id.
  let staged = stage();
  return {
    review(origin, account) {
      return staged?.resolve(origin, account);
    },
    propose(origin, account) {
      if (origin !== issuer || account !== reference) return undefined;
      return {
        ...(grant.allowMixedTest && { allowMixedTest: grant.allowMixedTest }),
        ...(permitsOpenTally(grant) && { allowOpenTally: true }),
        async propose(input) {
          if (!(await grant.propose(input))) return false;
          staged ??= stage();
          return !!staged;
        },
      };
    },
    approvedScope() {
      if (!staged) throw Error("approval-required");
      return staged.approvedScope();
    },
  };
}
