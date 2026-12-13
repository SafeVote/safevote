import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repairPoll } from "./repair-poll.ts";
import { repairRoles } from "./repair-roles.ts";

const root = mkdtempSync(join(tmpdir(), "safevote-repair-roles-"));
try {
  const poll = await repairPoll(root);
  const roles = await repairRoles(root, poll.pins, poll.roles);
  const before = roles.read();
  assert.match(before, /^[0-9a-f]{64}$/);
  assert.equal(roles.read(), before);
  const live = join(root, "roles"),
    prior = join(root, "before"),
    current = join(root, "after");
  cpSync(live, prior, { recursive: true });

  roles.revoke();
  const after = roles.read();
  assert.notEqual(after, before);
  assert.equal(roles.read(), after);
  cpSync(live, current, { recursive: true });

  // The approval journal alone, and then all three matching old files, cannot
  // restore an operator the independent supervisor observed being withdrawn.
  cpSync(join(prior, "approvals.sqlite"), join(live, "approvals.sqlite"));
  assert.throws(roles.read, /role-rollback/);
  cpSync(prior, live, { recursive: true });
  assert.throws(roles.read, /role-rollback/);
  cpSync(current, live, { recursive: true });
  assert.equal(roles.read(), after);
  const withdrawal = join(live, "withdrawal.sqlite");
  rmSync(withdrawal);
  assert.throws(roles.read, { code: "ENOENT" });
  assert(!existsSync(withdrawal));
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Role reconciliation detected a changed withdrawal, a rolled-back approval journal, a rollback of all three role stores and a missing withdrawal authority.",
);
