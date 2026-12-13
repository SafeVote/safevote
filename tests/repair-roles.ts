// Local supervisor fixture: the two original accounts are configured out of band.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Pins } from "../remote/format2/recording.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { openPollRoles, type RetainedRoles } from "../scripts/dev/poll-roles.ts";
import { readRepairRoleDigest } from "../scripts/dev/repair-roles.ts";

export interface RepairRoleBinding {
  readonly roll: string;
  readonly body: Buffer;
  readonly credential: Buffer;
}

export async function repairRoles(
  folder: string,
  pins: Pins,
  binding: RepairRoleBinding,
): Promise<{
  read(this: void): string;
  revoke(this: void): void;
}> {
  const directory = join(folder, "roles");
  await mkdir(directory, { mode: 0o700 });
  const journal = join(directory, "approvals.sqlite");
  const poll: PollBinding = {
    id: "repair",
    issuer: "https://repair.example",
    registrar: randomBytes(32).toString("base64url"),
    operator: randomBytes(32).toString("base64url"),
    scope: { definition: pins.definition, roll: binding.roll, code: pins.election },
    body: Buffer.from(binding.body),
    credential: Buffer.from(binding.credential),
  };
  const approval = openApprovalStore(journal);
  try {
    approval.stage(poll.id, poll.registrar, poll.scope);
    assert.equal(approval.approved(poll.id, poll.registrar, poll.scope), false);
    approval.approve(poll.id, poll.registrar, poll.scope);
  } finally {
    approval.close();
  }

  const openDirectory = () => openApprovalStore(journal, false);
  const initial = openPollRoles(directory, openDirectory, poll, "create");
  let retained: RetainedRoles;
  try {
    assert(initial.bound.active("registrar") && initial.bound.active("operator"));
    // The baseline already contains an accepted withdrawal. Restoring the
    // original role files would silently restore this registrar's access.
    initial.access.revoke(initial.directory, poll, "registrar", initial.retain().observed);
    assert(!initial.bound.active("registrar") && initial.bound.active("operator"));
    retained = initial.retain();
    assert.equal(retained.observed.serial, 1);
  } finally {
    initial.close();
  }
  return {
    read: () => readRepairRoleDigest(directory, openDirectory, poll, retained),
    revoke() {
      const live = openPollRoles(directory, openDirectory, poll, retained);
      try {
        assert(live.bound.active("operator"));
        live.access.revoke(live.directory, poll, "operator", retained.observed);
        assert(!live.bound.active("operator"));
        retained = live.retain();
        assert.equal(retained.observed.serial, 2);
      } finally {
        live.close();
      }
    },
  };
}
