// Synthetic rehearsal only. The supervisor authenticates the fixed account
// and opens the independent custodian with the reviewer's latest trusted prior.
// No route, account session or signing key is provided here.
import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { EnrollmentClaim } from "../format2/enrollment-proof.ts";
import type { RosterGrant } from "../format2/roster-approval.ts";
import type { AccessCheckpoint } from "./access-checkpoint.ts";
import { pollValues, type PollBinding, type openApprovalStore } from "./approval-store.ts";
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

// The poll was produced by a separate, successful enrollment. The supervisor
// authenticates its inputs and keeps the original access checkpoint separately.
// This commitment allows comparison but cannot reconstruct replacement bytes.
type PollJournal = Pick<ReturnType<typeof openApprovalStore>, "checkRosterPoll">;
type Access = Pick<AccessCheckpoint, "snapshot">;

function checkPoll(
  journal: PollJournal,
  account: string,
  authority: RosterRecovery,
  access: Access,
  poll: PollBinding,
  action: "bind" | "read",
): RosterSnapshot {
  const [id, registrar, definition, roll, code, issuer, operator, body, credential] =
    pollValues(poll);
  const scope = { definition, roll, code };
  const pinned = { id, registrar, scope, issuer, operator, body, credential };
  const head = authority.latest();
  const last = head.log.at(-1);
  const digest = hash(
    "sha256",
    "SafeVote/roster-poll/v1\0" +
      JSON.stringify([
        id,
        registrar,
        definition,
        roll,
        code,
        issuer,
        operator,
        hash("sha256", body),
        hash("sha256", credential),
      ]),
  );
  if (
    registrar !== account ||
    !last ||
    last.id !== id ||
    !isDeepStrictEqual(last.scope, scope) ||
    last.policy.issuer !== head.issuer ||
    last.policy.revision !== head.revision ||
    last.policy.roster !== head.roster ||
    head.pollDigest !== (action === "bind" ? undefined : digest)
  )
    throw Error("roster.unavailable");
  journal.checkRosterPoll(pinned, head, action, () => {
    if (access.snapshot(pinned).serial !== 0) throw Error("roster.unavailable");
    if (action === "bind") authority.bind(head, digest);
    else authority.copy(head);
    return true;
  });
  return head;
}

/** Read-only comparison at the handoff. No grant, rebind or role repair. */
export function inspectRosterPoll(
  journal: PollJournal,
  account: string,
  authority: RosterRecovery,
  access: Access,
  poll: PollBinding,
): RosterSnapshot {
  return checkPoll(journal, account, authority, access, poll, "read");
}

/** One attempt only. After an interruption use inspection, never a second bind. */
export function bindRosterPoll(
  journal: PollJournal,
  account: string,
  authority: RosterRecovery,
  access: Access,
  poll: PollBinding,
): RosterSnapshot {
  checkPoll(journal, account, authority, access, poll, "bind");
  return inspectRosterPoll(journal, account, authority, access, poll);
}
