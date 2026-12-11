// Kill the claiming process at SQLite's commit boundary. Only the parent
// has the ephemeral registrar key. Both processes verify the same signature.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { requestRosterApproval } from "../remote/format2/roster-approval.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { killAtCommit } from "./recorder-crash.ts";

const account = Buffer.alloc(32, 7).toString("base64url");
const challenge = (id: string) => hash("sha256", "challenge-" + id, "buffer");
const digest = (label: string) => hash("sha256", label);
function proposal(issuer: string, id = "current", revision = 9) {
  const policy = {
    issuer,
    reference: digest("election"),
    roster: digest("roster-" + id),
    revision,
  };
  const scope = {
    definition: digest("definition"),
    roll: digest("roll-" + id),
    code: digest("code-" + id),
  };
  return { id, policy, scope };
}

function exact(
  db: DatabaseSync,
  p: ReturnType<typeof proposal>,
  statement: Buffer,
  signature: Buffer,
  consumed: boolean,
) {
  const { id, policy, scope } = p;
  const row = db.prepare(`
    SELECT 1 FROM approvals WHERE id=? AND reference=? AND approved=1
      AND definition=? AND roll=? AND code=? AND roster_signed=1
      AND roster_issuer=? AND roster_reference=? AND roster_digest=? AND roster_revision=?
      AND enrollment_open=? AND challenge IS ? AND roster_statement IS ? AND roster_signature IS ?`);
  assert(
    row.get(
      id,
      account,
      scope.definition,
      scope.roll,
      scope.code,
      policy.issuer,
      policy.reference,
      policy.roster,
      policy.revision,
      consumed ? 0 : 1,
      consumed ? challenge(id) : null,
      consumed ? statement : null,
      consumed ? signature : null,
    ),
  );
}

async function interrupt(path: string, issuer: string, signature: Buffer, phase: string) {
  assert(phase === "before" || phase === "after");
  const p = proposal(issuer);
  const request = await requestRosterApproval(p.policy, p.scope);
  const grant = await request.verify(signature);
  const store = openApprovalStore(path, false, p.policy);
  killAtCommit(phase, (db) => {
    exact(db, p, request.statement, signature, true);
    if (phase === "before") assert(statSync(path + "-journal").size > 0);
    return phase;
  });
  store.claimEnrollment(p.id, account, p.scope, challenge(p.id), grant);
  assert.fail("child returned permission to enroll");
}

async function exercise(path: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  const issuer = Buffer.from(x, "base64url").toString("hex");
  const p = proposal(issuer);
  const other = [
    proposal(issuer, "older", 8),
    proposal(issuer, "same", 9),
    proposal(issuer, "newer", 10),
  ];
  for (const { id, policy, scope } of [p, ...other]) {
    const store = openApprovalStore(path, true, policy);
    try {
      store.stage(id, account, scope);
      store.approve(id, account, scope);
    } finally {
      store.close();
    }
  }
  const request = await requestRosterApproval(p.policy, p.scope);
  const signature = sign(null, request.statement, privateKey);
  const grant = await request.verify(signature);
  const check = (consumed: boolean) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      exact(db, p, request.statement, signature, consumed);
    } finally {
      db.close();
    }
  };

  // The very same request can reach COMMIT again only if the first child
  // left no partial claim. Neither child gets to return an acknowledgment.
  for (const phase of ["before", "after"]) {
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), path, issuer, signature.toString("hex"), phase],
      { encoding: "utf8", timeout: 30000 },
    );
    assert.ifError(child.error);
    assert.equal(child.signal, "SIGKILL", child.stderr);
    assert.equal(child.stdout, phase);
    const reopened = openApprovalStore(path, false, p.policy);
    try {
      assert(reopened.approved(p.id, account, p.scope));
      check(phase === "after");
      if (phase === "after") {
        for (const nonce of [challenge(p.id), challenge("retry")])
          assert.throws(
            () => reopened.claimEnrollment(p.id, account, p.scope, nonce, grant),
            /enrollment-unavailable/,
          );
      }
    } finally {
      reopened.close();
    }
  }

  // Even with a fresh ID, roll, code, challenge and valid signature, the
  // committed issuer/reference revision survives the lost reply.
  for (const { id, policy, scope } of other) {
    const r = await requestRosterApproval(policy, scope);
    const g = await r.verify(sign(null, r.statement, privateKey));
    const db = openApprovalStore(path, false, policy);
    try {
      const claim = (nonce: Buffer) => db.claimEnrollment(id, account, scope, nonce, g);
      if (policy.revision > p.policy.revision) {
        assert.throws(() => claim(challenge(p.id)), /enrollment-unavailable/);
        assert.equal(claim(challenge(id)), true);
      } else assert.throws(() => claim(challenge(id)), /enrollment-unavailable/);
    } finally {
      db.close();
    }
  }
  check(true);
}

mock.method(Date, "now", () => 1_800_000_007_000);
const [, , path, issuer, signature, phase] = process.argv;
if (path) {
  assert(issuer && signature && phase);
  await interrupt(path, issuer, Buffer.from(signature, "hex"), phase);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-roster-crash-"));
  try {
    await exercise(join(dir, "journal.sqlite"));
  } finally {
    mock.reset();
    rmSync(dir, { recursive: true, force: true });
  }
}
