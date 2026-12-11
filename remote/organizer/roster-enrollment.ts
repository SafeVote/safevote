// Synthetic rehearsal only. The supervisor authenticates the fixed account
// and opens the independent custodian with the reviewer's latest trusted prior.
// No route, account session or signing key is provided here.
import type { EnrollmentClaim } from "../format2/enrollment-proof.ts";
import type { RosterGrant } from "../format2/roster-approval.ts";
import type { openApprovalStore } from "./approval-store.ts";
import type { RosterRecovery, RosterSnapshot } from "./roster-recovery.ts";

type Journal = Pick<ReturnType<typeof openApprovalStore>, "claimEnrollment" | "checkRosterClaims">;

// Reconciliation is read-only. It cannot recreate the original caller's
// permission, repair a missing row, or infer that a device received a message.
export function inspectRosterEnrollment(
  journal: Journal,
  account: string,
  authority: RosterRecovery,
): RosterSnapshot {
  const head = authority.latest();
  journal.checkRosterClaims(account, head, () => {
    authority.copy(head);
    return true;
  });
  return head;
}

export function rosterEnrollmentClaim(
  journal: Journal,
  account: string,
  authority: RosterRecovery,
  id: string,
  grant: RosterGrant,
): EnrollmentClaim {
  return (scope, challenge) => {
    const prior = authority.latest();
    let permission: ReturnType<RosterRecovery["claim"]> | undefined;
    try {
      journal.claimEnrollment(id, account, scope, challenge, grant, {
        prior,
        spend() {
          authority.copy(prior);
          permission = authority.claim(id, grant, challenge);
          return true;
        },
      });
      // The journal committed. Lock it again for exact readback. Withdrawal
      // or correction between commits invalidates the original permission.
      const head = authority.latest();
      return journal.checkRosterClaims(account, head, () => {
        if (!permission) throw Error("roster.unavailable");
        authority.copy(head);
        authority.dispatch(permission);
        return true;
      });
    } finally {
      if (permission) authority.restart();
    }
  };
}
