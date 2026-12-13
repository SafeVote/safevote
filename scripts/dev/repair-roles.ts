// Read the stopped poll's private role evidence against the supervisor's retained observation.
import { hash } from "node:crypto";
import { digest } from "../../remote/format2/count-signer-checkpoint.ts";
import { pollCommitment } from "../../remote/organizer/access-withdrawal.ts";
import { pollValues, type PollBinding } from "../../remote/organizer/approval-store.ts";
import { sameSuccession, successionValues } from "../../remote/organizer/succession.ts";
import { openPollRoles, type RetainedRoles } from "./poll-roles.ts";

export function readRepairRoleDigest(
  folder: string,
  openDirectory: Parameters<typeof openPollRoles>[1],
  poll: PollBinding,
  prior: RetainedRoles,
): string {
  if (!prior || !digest(prior.id)) throw Error("invalid-retained-roles");
  // Check even the independently supplied state against the original assignments.
  successionValues(poll, prior.observed);
  const session = openPollRoles(folder, openDirectory, poll, prior);
  try {
    const current = session.retain();
    if (current.id !== prior.id || !sameSuccession(current.observed, prior.observed))
      throw Error("repair-role-mismatch");
    const binding = pollCommitment(pollValues(poll), current.id);
    // The fixed field order distinguishes an original withdrawal, an appointment
    // and its later withdrawal, even when multiple states end in a vacant role.
    const changes = successionValues(poll, current.observed);
    return hash("sha256", "SafeVote/repair-roles/v1\0" + JSON.stringify([binding, ...changes]));
  } finally {
    session.close();
  }
}
