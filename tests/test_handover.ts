// Script the decision points at which another supervisor can change the poll
// or an authenticated session can age out. No terminal or HTTP server needed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { handover } from "../remote/organizer/handover.ts";
import { pollAccess } from "../remote/organizer/management.ts";
import { recentAccounts } from "../remote/organizer/recent-accounts.ts";
import type { Role } from "../remote/organizer/succession.ts";

const code = (n: number) => Buffer.alloc(32, n).toString("base64url");
const poll: PollBinding = {
  id: "handover",
  issuer: "http://localhost:9090",
  registrar: code(1),
  operator: code(2),
  scope: { definition: "12".repeat(32), roll: "34".repeat(32), code: "56".repeat(32) },
  body: Buffer.of(1),
  credential: Buffer.of(2),
};
const dir = mkdtempSync(join(tmpdir(), "sv-handover-"));
const directory = openApprovalStore(join(dir, "directory.sqlite"));
const checkpoint = openAccessCheckpoint(join(dir, "checkpoint.sqlite"), true);
const access = pollAccess(checkpoint);
const snapshot = () => access.snapshot(directory, poll);
let now = 10_000;
const accounts = recentAccounts(() => now);

// Supplying a reply also asserts that the controller actually requested it,
// in order, for exactly this role and operation.
async function request(
  action: "assign" | "revoke",
  role: Role,
  account?: string,
  decision?: boolean | (() => Promise<boolean>),
) {
  const prompts: string[] = [];
  const change = handover(access, directory, poll, accounts.recent, {
    async reference(requested) {
      assert.equal(requested, role);
      assert(account !== undefined, "unexpected account prompt");
      prompts.push("reference");
      return account;
    },
    async confirm(operation, requested) {
      assert.equal(operation, action);
      assert.equal(requested, role);
      assert(decision !== undefined, "unexpected confirmation");
      prompts.push("confirm");
      return typeof decision === "function" ? decision() : decision;
    },
  });
  const result = await change(action, role);
  assert.deepEqual(prompts, [
    ...(account === undefined ? [] : ["reference"]),
    ...(decision === undefined ? [] : ["confirm"]),
  ]);
  return result;
}

try {
  directory.stage(poll.id, poll.registrar, poll.scope);
  directory.approve(poll.id, poll.registrar, poll.scope);
  directory.bindPoll(poll);
  checkpoint.initialize(poll);
  const initial = snapshot();
  assert.equal(await request("assign", "registrar"), "unchanged");
  assert.equal(await request("revoke", "registrar", undefined, false), "unchanged");
  assert.deepEqual(snapshot(), initial);
  assert.equal(await request("revoke", "registrar", undefined, true), "revoked");
  const vacant = { ...initial, registrar: null, serial: 1 };
  assert.deepEqual(snapshot(), vacant);
  assert.equal(await request("revoke", "registrar"), "unchanged");
  for (const action of ["revoke", "assign"] as const) {
    // @ts-expect-error JavaScript callers can pass an unknown role.
    assert.equal(await request(action, "viewer"), "unchanged");
  }
  // @ts-expect-error Unrecognized commands cannot fill a vacancy.
  assert.equal(await request("replace", "registrar"), "unchanged");

  const registrar = code(3);
  const operator = code(4);
  accounts.observe(poll.registrar, now);
  accounts.observe(poll.operator, now);
  accounts.observe(registrar, now - 901);
  for (const account of ["", "bad", poll.registrar, poll.operator, registrar, code(5)])
    assert.equal(await request("assign", "registrar", account), "unchanged");
  accounts.observe(registrar, now - 900);
  assert.equal(await request("assign", "registrar", registrar, false), "unchanged");
  const expired = await request("assign", "registrar", registrar, async () => {
    now++;
    return true;
  });
  assert.equal(expired, "unchanged");
  assert.deepEqual(snapshot(), vacant);

  // The registrar vacancy remains open, but the operator has changed. Both
  // pending confirmations refer to the old pair of assignments.
  accounts.observe(registrar, now);
  accounts.observe(operator, now);
  const staleAssignment = await request("assign", "registrar", registrar, async () => {
    const staleRevoke = await request("revoke", "operator", undefined, async () => {
      assert.equal(await request("revoke", "operator", undefined, true), "revoked");
      assert.equal(await request("assign", "operator", operator, true), "assigned");
      return true;
    });
    assert.equal(staleRevoke, "unchanged");
    return true;
  });
  assert.equal(staleAssignment, "unchanged");
  const changed = { ...vacant, serial: 3, operator, operatorSuccessor: operator };
  assert.deepEqual(snapshot(), changed);
  assert.equal(await request("assign", "registrar", operator), "unchanged");
  assert.equal(await request("assign", "registrar", registrar, true), "assigned");
  assert.deepEqual(snapshot(), { ...changed, serial: 4, registrar, registrarSuccessor: registrar });
} finally {
  checkpoint.close();
  directory.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log("Both organizer handovers, stale decisions, cancellations and account expiry passed.");
