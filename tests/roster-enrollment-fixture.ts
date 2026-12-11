// A real signed claim for a synthetic poll. No live device or replacement key.
import assert from "node:assert/strict";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { requestRosterApproval, type RosterGrant } from "../remote/format2/roster-approval.ts";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { openRosterGroup } from "../remote/organizer/roster-authority.ts";
import { rosterEnrollmentClaim } from "../remote/organizer/roster-enrollment.ts";
import type { RosterStage } from "../remote/organizer/roster-recovery.ts";

export const account: string = Buffer.alloc(32, 4).toString("base64url");
export const reference: string = hash("sha256", "town");
export const nonce: Buffer = Buffer.alloc(32, 6);

type Plans = Parameters<typeof openRosterGroup>[1];

export function registrar(): {
  issuer: string;
  approve(stage: RosterStage): Promise<{ signature: Buffer; grant: RosterGrant }>;
} {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  return {
    issuer: Buffer.from(x, "base64url").toString("hex"),
    async approve({ policy, scope }: RosterStage) {
      const request = await requestRosterApproval(policy, scope);
      const signature = sign(null, request.statement, privateKey);
      return { signature, grant: await request.verify(signature) };
    },
  };
}

export function approve(path: string, stage: RosterStage): ReturnType<typeof openApprovalStore> {
  const db = openApprovalStore(path, true, stage.policy);
  db.stage(stage.id, account, stage.scope);
  db.approve(stage.id, account, stage.scope);
  return db;
}

export function synthetic(issuer: string): { stage: RosterStage; plans: Plans } {
  const policy = { issuer, reference, roster: hash("sha256", "register"), revision: 1 };
  const scope = {
    definition: hash("sha256", "d"),
    roll: hash("sha256", "r"),
    code: hash("sha256", "c"),
  };
  const stage = { policy, scope, id: "first" };
  return { stage, plans: [{ original: policy, reviews: [stage] }] };
}

export function bindingInputs(issuer: string): {
  plans: Plans;
  stage: RosterStage;
  corrected: RosterStage;
  poll: PollBinding;
} {
  const { stage } = synthetic(issuer);
  const corrected = {
    id: "second",
    policy: { ...stage.policy, revision: 2, roster: hash("sha256", "new") },
    scope: { ...stage.scope, code: hash("sha256", "second") },
  };
  const plans = [{ original: stage.policy, reviews: [stage, corrected] }];
  const poll = {
    id: stage.id,
    scope: stage.scope,
    issuer: "https://example.org",
    registrar: account,
    operator: Buffer.alloc(32, 7).toString("base64url"),
    body: Buffer.of(1),
    credential: Buffer.of(2),
  };
  return { stage, corrected, plans, poll };
}

export async function prepareBinding(
  path: string,
): Promise<ReturnType<typeof bindingInputs> & { id: string }> {
  const key = registrar();
  const { stage, corrected, plans, poll } = bindingInputs(key.issuer);
  const { grant } = await key.approve(stage);
  const group = openRosterGroup(path + ".authority", plans, "create");
  const journal = approve(path, stage);
  const access = openAccessCheckpoint(path + ".access", true);
  try {
    access.initialize(poll);
    const authority = group.authority(reference);
    rosterEnrollmentClaim(journal, account, authority, stage.id, grant)(stage.scope, nonce);
    return { id: group.id, plans, stage, corrected, poll };
  } finally {
    journal.close();
    access.close();
    group.close();
  }
}
