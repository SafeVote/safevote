// A private synthetic enrollment. No restart can repeat a claimed device
// round, even when the local journal still shows it as available.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestDevice } from "../remote/format2/device.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { requestRosterApproval } from "../remote/format2/roster-approval.ts";
import { provisionTestElection, type TestProposal } from "../remote/format2/setup.ts";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { importRosterCheckpoint, openRosterGroup } from "../remote/organizer/roster-authority.ts";
import {
  bindRosterPoll,
  inspectRosterEnrollment,
  inspectRosterPoll,
  rosterEnrollmentClaim,
} from "../remote/organizer/roster-enrollment.ts";
import type { RosterStage } from "../remote/organizer/roster-recovery.ts";
import { killAtCommit } from "./recorder-crash.ts";

const account = Buffer.alloc(32, 4).toString("base64url");
const reference = hash("sha256", "town");
const nonce = Buffer.alloc(32, 6);
const denied = /roster\.unavailable|enrollment-unavailable/;
const noPoll = /roster\.unavailable|approval-mismatch/;

function registrar() {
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

function approve(path: string, stage: RosterStage) {
  const db = openApprovalStore(path, true, stage.policy);
  db.stage(stage.id, account, stage.scope);
  db.approve(stage.id, account, stage.scope);
  return db;
}

function synthetic(issuer: string) {
  const policy = { issuer, reference, roster: hash("sha256", "register"), revision: 1 };
  const scope = {
    definition: hash("sha256", "d"),
    roll: hash("sha256", "r"),
    code: hash("sha256", "c"),
  };
  const stage = { policy, scope, id: "first" };
  return { stage, plans: [{ original: policy, reviews: [stage] }] };
}

// Kill on either side of the *local* commit, with the independent claim
// already durable. Only the parent process has the registrar's private key.
async function interrupt(path: string, issuer: string, id: string, signed: string, phase: string) {
  const { stage, plans } = synthetic(issuer);
  const request = await requestRosterApproval(stage.policy, stage.scope);
  const grant = await request.verify(Buffer.from(signed, "hex"));
  const group = openRosterGroup(path + ".authority", plans, { id });
  const db = openApprovalStore(path, false, stage.policy);
  assert(phase === "before" || phase === "after");
  killAtCommit(phase, (store) => {
    if (
      store.prepare("SELECT 1 FROM sqlite_schema WHERE name='approvals'").get() &&
      store.prepare("SELECT 1 FROM approvals WHERE challenge=?").get(nonce)
    )
      return phase;
    return undefined;
  });
  rosterEnrollmentClaim(
    db,
    account,
    group.authority(reference),
    stage.id,
    grant,
  )(stage.scope, nonce);
  assert.fail("unexpected permission");
}

async function restart(path: string, phase: string) {
  const key = registrar();
  const { stage, plans } = synthetic(key.issuer);
  const { signature, grant } = await key.approve(stage);
  const first = openRosterGroup(path + ".authority", plans, "create");
  const { id } = first;
  first.close();
  approve(path, stage).close();
  const child = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), path, key.issuer, id, signature.toString("hex"), phase],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, phase);
  const group = openRosterGroup(path + ".authority", plans, { id });
  const journal = openApprovalStore(path, false, stage.policy);
  try {
    const authority = group.authority(reference);
    const head = authority.latest();
    assert.equal(head.log.length, 1);
    assert.equal(head.log[0]?.challenge, nonce.toString("hex"));
    const check = () => inspectRosterEnrollment(journal, account, authority);
    if (phase === "before") assert.throws(check, denied);
    else assert.deepEqual(check(), head);
    for (const bytes of [nonce, Buffer.alloc(32, 7)]) {
      const claim = rosterEnrollmentClaim(journal, account, authority, stage.id, grant);
      assert.throws(() => claim(stage.scope, bytes), denied);
    }
    assert(!authority.hasPending());
    assert.deepEqual(authority.latest(), head);
    if (phase === "after") {
      const local = new DatabaseSync(path);
      try {
        local.exec("UPDATE approvals SET roster_signature=zeroblob(64)");
      } finally {
        local.close();
      }
      assert.throws(check, denied);
    }
  } finally {
    journal.close();
    group.close();
  }
}

async function withdraw(path: string) {
  const key = registrar();
  const { stage, plans } = synthetic(key.issuer);
  const { grant } = await key.approve(stage);
  const group = openRosterGroup(path + ".authority", plans, "create");
  const peer = openRosterGroup(path + ".authority", plans, { id: group.id });
  const db = approve(path, stage);
  try {
    const owner = group.authority(reference);
    const other = peer.authority(reference);
    const claim = rosterEnrollmentClaim(
      {
        claimEnrollment(...args) {
          db.claimEnrollment(...args);
          other.change(other.latest(), null);
          return true;
        },
        checkRosterClaims: db.checkRosterClaims.bind(db),
      },
      account,
      owner,
      stage.id,
      grant,
    );
    assert.throws(() => claim(stage.scope, nonce), denied);
    assert(!owner.hasPending());
    const saved = inspectRosterEnrollment(db, account, owner);
    assert.equal(saved.issuer, null);
    assert.equal(saved.log.length, 1);
  } finally {
    db.close();
    peer.close();
    group.close();
  }
}

function roster(proposal: TestProposal) {
  return hash(
    "sha256",
    "safevote-test-roster-v1\n" +
      proposal.registrations
        .map(({ handle, style }) => Buffer.from(handle).toString("hex") + " " + style + "\n")
        .join(""),
  );
}

// The independent close of enrollment must survive a local rollback. The
// second reviewed revision is otherwise eligible for a pre-poll correction.
async function bindingGap(path: string) {
  const key = registrar();
  const { stage } = synthetic(key.issuer);
  const corrected = {
    id: "second",
    policy: { ...stage.policy, revision: 2, roster: hash("sha256", "new") },
    scope: { ...stage.scope, code: hash("sha256", "second") },
  };
  const plans = [{ original: stage.policy, reviews: [stage, corrected] }];
  const group = openRosterGroup(path + ".authority", plans, "create");
  const journal = approve(path, stage);
  const access = openAccessCheckpoint(path + ".access", true);
  const poll = {
    id: stage.id,
    scope: stage.scope,
    issuer: "https://example.org",
    registrar: account,
    operator: Buffer.alloc(32, 7).toString("base64url"),
    body: Buffer.of(1),
    credential: Buffer.of(2),
  };
  try {
    access.initialize(poll);
    const authority = group.authority(reference);
    const { grant } = await key.approve(stage);
    rosterEnrollmentClaim(journal, account, authority, stage.id, grant)(stage.scope, nonce);
    const prior = authority.latest();
    const local = new DatabaseSync(path);
    try {
      local.exec(`CREATE TRIGGER stop BEFORE INSERT ON poll_bindings BEGIN
        SELECT RAISE(ABORT, 'binding interrupted'); END`);
      assert.throws(
        () => bindRosterPoll(journal, account, authority, access, poll),
        /binding interrupted/,
      );
      local.exec("DROP TRIGGER stop");
      assert.equal(local.prepare("SELECT poll_bound FROM approvals").get()?.["poll_bound"], 0);
      assert.equal(local.prepare("SELECT count(*) AS n FROM poll_bindings").get()?.["n"], 0);
    } finally {
      local.close();
    }
    const retained = authority.latest();
    assert(retained.pollDigest);
    assert.deepEqual(retained.log, prior.log);
    assert.throws(() => authority.update(retained, 2, corrected.policy.roster), denied);
    assert.throws(() => bindRosterPoll(journal, account, authority, access, poll), denied);
    assert.throws(() => inspectRosterPoll(journal, account, authority, access, poll), noPoll);
    assert.throws(() => inspectRosterEnrollment(journal, account, authority), denied);
    assert.deepEqual(authority.latest(), retained);
  } finally {
    journal.close();
    access.close();
    group.close();
  }
}

function checkRestores(
  path: string,
  plans: Parameters<typeof openRosterGroup>[1],
  checked: ReturnType<typeof importRosterCheckpoint>,
  stage: RosterStage,
  poll: PollBinding,
) {
  // The export also stops a restored custodian with every claim still intact.
  assert.throws(() => openRosterGroup(path + ".prior-authority", plans, checked), denied);
  const group = openRosterGroup(path + ".authority", plans, checked);
  const access = openAccessCheckpoint(path + ".access", false);
  const journal = openApprovalStore(path, false, stage.policy);
  const restored = openApprovalStore(path + ".before-binding", false, stage.policy);
  try {
    const current = group.authority(reference);
    const head = inspectRosterPoll(journal, account, current, access, poll);
    assert(head.pollDigest);
    assert.equal(head.path.at(-1), "bind");
    // Restore the *entire* pre-binding database. Both signed claims match,
    // neither the marker nor the poll row survived. No repair is attempted.
    assert.throws(() => inspectRosterEnrollment(restored, account, current), denied);
    assert.throws(() => inspectRosterPoll(restored, account, current, access, poll), noPoll);
    assert.throws(() => bindRosterPoll(restored, account, current, access, poll), denied);
    assert.throws(() => restored.snapshot(poll), /approval-mismatch/);
    assert.deepEqual(current.latest(), head);
    // Coherent local binding and access copies for another operator still
    // disagree with the commitment, even when every other byte is the same.
    const other = { ...poll, operator: Buffer.alloc(32, 9).toString("base64url") };
    const replacement = openAccessCheckpoint(path + ".other", true);
    try {
      replacement.initialize(other);
      restored.bindPoll(other);
      assert.deepEqual(restored.snapshot(other), replacement.snapshot(other));
      assert.throws(
        () => inspectRosterPoll(restored, account, current, replacement, other),
        denied,
      );
    } finally {
      replacement.close();
    }
    const inspect = () => inspectRosterPoll(journal, account, current, access, poll);
    access.revoke(poll, "operator");
    assert.throws(inspect, denied);
    journal.revoke(poll, "operator");
    assert.throws(inspect, denied);
    // Even two matching copies cannot restore the initial handoff after a
    // successor has taken the role and then retired.
    for (const directory of [access, journal]) {
      directory.change(poll, directory.snapshot(poll), "operator", other.operator);
      directory.revoke(poll, "operator");
      assert.equal(directory.snapshot(poll).serial, 3);
    }
    assert.deepEqual(journal.snapshot(poll), access.snapshot(poll));
    assert.throws(inspect, denied);
    assert.throws(() => inspectRosterEnrollment(journal, account, current), denied);
    current.change(head, null);
    assert.equal(current.latest().pollDigest, head.pollDigest);
  } finally {
    journal.close();
    restored.close();
    access.close();
    group.close();
  }
}

async function lostDevice(path: string) {
  const key = registrar();
  const authorities = createTestAuthorities();
  const old = await openTestDevice();
  const next = await openTestDevice();
  const proposal = freshTestProposal();
  let calls = 0;
  const first = await prepareTestRoll(proposal, authorities, {
    publicKey: old.publicKey,
    async enroll(scope, message) {
      calls++;
      await old.enroll(scope, message);
      await old.close();
      throw Error("lost-device");
    },
  });
  const second = await prepareTestRoll(
    {
      ...proposal,
      registrations: proposal.registrations.map((r, i) =>
        i === 2 ? { handle: r.handle, style: "west" as const } : r,
      ),
    },
    authorities,
    next,
  );
  try {
    const reviews = [first, second].map(({ scope, proposal: reviewed }, i) => ({
      id: "review-" + i,
      scope,
      policy: { issuer: key.issuer, reference, roster: roster(reviewed), revision: i + 1 },
    }));
    const [a, b] = reviews;
    assert(a && b);
    assert.notEqual(a.scope.code, b.scope.code);
    assert.notEqual(a.policy.roster, b.policy.roster);
    const plans = [{ original: a.policy, reviews }];
    const original = openRosterGroup(path + ".authority", plans, "create");
    copyFileSync(path + ".authority", path + ".unspent");
    const journal = approve(path, a);
    const { grant } = await key.approve(a);
    const authority = original.authority(reference);
    try {
      const wrong = rosterEnrollmentClaim(
        journal,
        Buffer.alloc(32, 3).toString("base64url"),
        authority,
        a.id,
        grant,
      );
      assert.throws(() => wrong(a.scope, nonce), denied);
      assert.equal(authority.latest().serial, 0);
      const claim = rosterEnrollmentClaim(journal, account, authority, a.id, grant);
      await assert.rejects(first.enroll(a.scope, claim), /lost-device/);
      assert.equal(calls, 1);
    } finally {
      journal.close();
      original.close();
    }

    // An independent reviewer retains the complete prior before correction.
    const reviewer = openRosterGroup(path + ".authority", plans, { id: original.id });
    const prior = reviewer.exportCheckpoint();
    reviewer.close();
    const pinned = importRosterCheckpoint(prior.bytes, plans, {
      id: original.id,
      digest: prior.digest,
    });
    assert.throws(() => openRosterGroup(path + ".unspent", plans, pinned), denied);
    copyFileSync(path, path + ".backup");
    const group = openRosterGroup(path + ".authority", plans, pinned);
    const reopened = approve(path, b);
    let retained: ReturnType<typeof group.exportCheckpoint>;
    let poll: PollBinding;
    try {
      const current = group.authority(reference);
      const before = inspectRosterEnrollment(reopened, account, current);
      assert.equal(before.log.length, 1);
      assert(!current.hasPending());
      const retry = openApprovalStore(path, false, a.policy);
      try {
        const stale = rosterEnrollmentClaim(retry, account, current, a.id, grant);
        assert.throws(() => stale(a.scope, nonce), denied);
      } finally {
        retry.close();
      }
      current.update(before, b.policy.revision, b.policy.roster);
      const corrected = await key.approve(b);
      const claim = rosterEnrollmentClaim(reopened, account, current, b.id, corrected.grant);
      const roll = await second.enroll(b.scope, claim);
      try {
        const opening = await provisionTestElection(roll.keys, authorities, second.proposal);
        assert.equal(opening.pins.election, b.scope.code);
        assert.deepEqual(
          inspectRosterEnrollment(reopened, account, current).log.map((s) => s.id),
          [a.id, b.id],
        );
        assert.equal(calls, 1);
        poll = {
          id: b.id,
          scope: b.scope,
          issuer: "https://example.org",
          registrar: account,
          operator: Buffer.alloc(32, 7).toString("base64url"),
          body: opening.reissue,
          credential: opening.replacement.credential,
        };
        copyFileSync(path, path + ".before-binding");
        copyFileSync(path + ".authority", path + ".prior-authority");
        const access = openAccessCheckpoint(path + ".access", true);
        try {
          access.initialize(poll);
          const beforeBinding = current.latest();
          assert.throws(
            () =>
              bindRosterPoll(reopened, account, current, access, {
                ...poll,
                id: a.id,
                scope: a.scope,
              }),
            denied,
          );
          assert.throws(
            () =>
              bindRosterPoll(reopened, account, current, access, {
                ...poll,
                operator: Buffer.alloc(32, 9).toString("base64url"),
              }),
            /access-checkpoint-mismatch/,
          );
          assert.deepEqual(current.latest(), beforeBinding);
          const after = bindRosterPoll(reopened, account, current, access, poll);
          assert.equal(after.serial, beforeBinding.serial + 1);
          assert.deepEqual(after.log, beforeBinding.log);
          retained = group.exportCheckpoint();
          assert.throws(() => bindRosterPoll(reopened, account, current, access, poll), denied);
        } finally {
          access.close();
        }
        const inspect = () => inspectRosterEnrollment(reopened, account, current);
        assert.throws(inspect, denied);
        // A partial restore lost the marker but the bound poll still exists.
        copyFileSync(path, path + ".partial");
        const local = new DatabaseSync(path + ".partial");
        try {
          assert.equal(
            local.prepare("UPDATE approvals SET poll_bound=0 WHERE id=?").run(b.id).changes,
            1,
          );
        } finally {
          local.close();
        }
        const partial = openApprovalStore(path + ".partial", false, b.policy);
        // Even without the latest checkpoint the leftover binding row
        // independently rules out a pre-poll recovery.
        const older = openRosterGroup(path + ".prior-authority", plans, pinned);
        try {
          assert.throws(
            () => inspectRosterEnrollment(partial, account, older.authority(reference)),
            denied,
          );
        } finally {
          older.close();
          partial.close();
        }
      } finally {
        await roll.close();
      }
      const restored = openApprovalStore(path + ".backup", false, a.policy);
      try {
        assert.throws(() => inspectRosterEnrollment(restored, account, current), denied);
      } finally {
        restored.close();
      }
    } finally {
      group.close();
      reopened.close();
    }
    const verified = importRosterCheckpoint(retained.bytes, plans, {
      id: original.id,
      digest: retained.digest,
      prior: pinned.prior,
    });
    checkRestores(path, plans, verified, b, poll);
  } finally {
    await Promise.all([old.close(), next.close(), first.close(), second.close()]);
  }
}

mock.method(Date, "now", () => 1_800_000_007_000);
const [, , path, issuer, id, signature, phase] = process.argv;
if (path) {
  assert(issuer && id && signature && phase);
  await interrupt(path, issuer, id, signature, phase);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-roster-enrollment-"));
  try {
    for (const step of ["before", "after"]) await restart(join(dir, step), step);
    await withdraw(join(dir, "withdraw"));
    await bindingGap(join(dir, "gap"));
    await lostDevice(join(dir, "journal"));
    console.log(
      "Roster enrollment: interrupted commits, corrected roster, retained binding and restore checks",
    );
  } finally {
    mock.reset();
    rmSync(dir, { recursive: true, force: true });
  }
}
