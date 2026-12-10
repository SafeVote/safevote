// The session asks the terminal for a decision. Neither the terminal nor a
// dashboard is allowed to choose a checkpoint or apply a role change.
import type { PollBinding, PollDirectory } from "./approval-store.ts";
import type { pollAccess } from "./management.ts";
import { advanceSuccession, sameSuccession, type Role } from "./succession.ts";

export interface RoleDialog {
  reference(role: Role): Promise<string>;
  confirm(action: "revoke" | "assign", role: Role): Promise<boolean>;
}

export type RoleResult = "unchanged" | "revoked" | "assigned";

export function handover(
  access: ReturnType<typeof pollAccess>,
  directory: PollDirectory,
  poll: PollBinding,
  recent: (reference: string) => boolean,
  dialog: RoleDialog,
): (action: "revoke" | "assign", role: Role) => Promise<RoleResult> {
  return async (action, role) => {
    if (
      (role !== "operator" && role !== "registrar") ||
      (action !== "assign" && action !== "revoke")
    )
      return "unchanged";
    const prior = access.snapshot(directory, poll);
    if (action === "revoke") {
      if (prior[role] === null || !(await dialog.confirm(action, role))) return "unchanged";
      // Never withdraw a different holder after a delayed confirmation.
      if (!sameSuccession(prior, access.snapshot(directory, poll))) return "unchanged";
      access.revoke(directory, poll, role, prior);
      return "revoked";
    }
    if (prior[role] !== null) return "unchanged";
    const reference = await dialog.reference(role);
    if (!recent(reference)) return "unchanged";
    try {
      advanceSuccession(poll, prior, role, reference);
    } catch (error) {
      if (error instanceof Error && error.message === "invalid-succession") return "unchanged";
      throw error;
    }
    if (!(await dialog.confirm(action, role)) || !recent(reference)) return "unchanged";
    if (!sameSuccession(prior, access.snapshot(directory, poll))) return "unchanged";
    access.assign(directory, poll, prior, role, reference);
    return "assigned";
  };
}
