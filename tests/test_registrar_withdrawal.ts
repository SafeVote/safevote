// Only the disposable child intercepts COMMIT. Every recovery starts with
// fresh handles and no memory of the last approved assignment.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { pollAccess } from "../remote/organizer/management.ts";
import { bindPollAccess } from "../remote/organizer/poll-access.ts";
import { openRosterGroup } from "../remote/organizer/roster-authority.ts";
import { bindRosterPoll, inspectRosterPoll } from "../remote/organizer/roster-enrollment.ts";
import type { Role } from "../remote/organizer/succession.ts";
import { killAtCommit } from "./recorder-crash.ts";
import { account, prepareBinding, reference } from "./roster-enrollment-fixture.ts";

const code = (n: number) => Buffer.alloc(32, n).toString("base64url");
const poll: PollBinding = {
  id: "withdrawal",
  issuer: "https://example.org",
  registrar: code(1),
  operator: code(2),
  scope: { definition: "12".repeat(32), roll: "34".repeat(32), code: "56".repeat(32) },
  body: Buffer.of(1),
  credential: Buffer.of(2),
};
const mismatch = { message: "access-checkpoint-mismatch" };

function provision(path: string) {
  const journal = openApprovalStore(path);
  const checkpoint = openAccessCheckpoint(path + ".access", true, { path: path + ".independent" });
  try {
    journal.stage(poll.id, poll.registrar, poll.scope);
    journal.approve(poll.id, poll.registrar, poll.scope);
    journal.bindPoll(poll);
    checkpoint.initialize(poll);
    assert(checkpoint.withdrawalId);
    return { path: path + ".independent", id: checkpoint.withdrawalId };
  } finally {
    checkpoint.close();
    journal.close();
  }
}

type Decision = ReturnType<typeof provision>;
function reopen(
  path: string,
  decision: Decision,
  check: (
    access: ReturnType<typeof pollAccess>,
    journal: ReturnType<typeof openApprovalStore>,
  ) => void,
) {
  const checkpoint = openAccessCheckpoint(path + ".access", false, decision);
  const journal = openApprovalStore(path, false);
  try {
    check(pollAccess(checkpoint), journal);
  } finally {
    journal.close();
    checkpoint.close();
  }
}

// Copy both local mirrors only after closing them. Their agreement alone
// used to let a fresh supervisor recover an earlier holder.
function copyPair(path: string, other: string) {
  copyFileSync(path, other);
  copyFileSync(path + ".access", other + ".access");
}

function rollback(path: string, role: Role) {
  const decision = provision(path);
  const original = path + ".original";
  const vacancy = path + ".vacancy";
  const successor = path + ".successor";
  copyPair(path, original);
  reopen(path, decision, (access, journal) => {
    const initial = bindPollAccess(access, journal, poll);
    assert(initial.active(role));
    access.revoke(journal, poll, role);
    assert(!initial.active(role));
  });
  copyPair(path, vacancy);
  // Two legitimate appointments reached the same serial in separate test
  // branches, starting from identical files and the same independent ID.
  const fork = path + ".fork";
  copyPair(path, fork);
  copyFileSync(decision.path, fork + ".independent");
  for (const [branch, holder] of [
    [path, code(3)],
    [fork, code(4)],
  ] as const) {
    reopen(branch, { ...decision, path: branch + ".independent" }, (access, journal) => {
      const prior = access.snapshot(journal, poll);
      assert.equal(prior[role], null);
      access.assign(journal, poll, prior, role, holder);
      const live = bindPollAccess(access, journal, poll);
      assert.equal(live.serial(), 2);
      assert.equal(live[role], holder);
      assert(live.active(role));
    });
  }
  assert.throws(() => openAccessCheckpoint(fork + ".access", false, decision), mismatch);
  copyPair(path, successor);
  reopen(path, decision, (access, journal) => {
    access.revoke(journal, poll, role);
    assert.equal(access.snapshot(journal, poll).serial, 3);
  });
  // Both successors are retired. The same serial and identical active accounts
  // must not conceal different successor histories.
  reopen(fork, { ...decision, path: fork + ".independent" }, (access, journal) => {
    access.revoke(journal, poll, role);
    assert.equal(access.snapshot(journal, poll).serial, 3);
  });
  assert.throws(() => openAccessCheckpoint(fork + ".access", false, decision), mismatch);
  const latest = path + ".latest";
  copyPair(path, latest);
  for (const old of [original, vacancy, successor]) {
    copyPair(old, path);
    assert.throws(() => openAccessCheckpoint(path + ".access", false, decision), mismatch);
    assert.throws(() => openAccessCheckpoint(path + ".access", false), /wrong-access-checkpoint/);
  }
  copyPair(latest, path);
  assert.throws(
    () => openAccessCheckpoint(path + ".access", false, { ...decision, id: "00".repeat(32) }),
    mismatch,
  );
  assert.throws(
    () => openAccessCheckpoint(path + ".access", false, { ...decision, path: path + ".missing" }),
    { code: "ENOENT" },
  );
  reopen(path, decision, (access, journal) => {
    const live = bindPollAccess(access, journal, poll);
    assert(!live.active(role));
    assert(live.active(role === "operator" ? "registrar" : "operator"));
    assert.equal(live.serial(), 3);
  });
}

// The handoff commitment must distinguish a protected binding from the
// old two-store format, even at the identical original pair of accounts.
async function handoff(path: string) {
  const { id, plans, stage, poll: bound } = await prepareBinding(path);
  const group = openRosterGroup(path + ".authority", plans, { id });
  const journal = openApprovalStore(path, false, stage.policy);
  const control = openAccessCheckpoint(path + ".access", false);
  const guarded = openAccessCheckpoint(path + ".guarded", true, { path: path + ".decision" });
  const other = openAccessCheckpoint(path + ".other", true, { path: path + ".second" });
  try {
    const authority = group.authority(reference);
    guarded.initialize(bound);
    other.initialize(bound);
    const inspect = (checkpoint: typeof guarded) =>
      inspectRosterPoll(journal, account, authority, checkpoint, bound);
    const head = bindRosterPoll(journal, account, authority, guarded, bound);
    const stale = guarded.snapshot(bound);
    assert.deepEqual(inspect(guarded), head);
    for (const replacement of [control, other]) {
      assert.deepEqual(replacement.snapshot(bound), stale);
      assert.throws(() => inspect(replacement), /roster\.unavailable/);
    }
    // Interrupt before the local journal follows. A copied handle returning
    // the old assignments would now agree with every local journal field.
    guarded.revoke(bound, "registrar");
    assert.deepEqual(journal.snapshot(bound), stale);
    assert.throws(() => inspect(guarded), /roster\.unavailable/);
    assert.throws(() => inspect({ ...guarded, snapshot: () => stale }), /roster\.unavailable/);
    assert.deepEqual(authority.latest(), head);
  } finally {
    other.close();
    guarded.close();
    control.close();
    journal.close();
    group.close();
  }
}

function interrupt(path: string, id: string, file: string, point: string) {
  assert(point === "before" || point === "after");
  reopen(path, { path: path + ".independent", id }, (access, journal) => {
    killAtCommit(point, (db) => {
      // Ignore read-only commits on each fresh connection.
      if (db.location() === file && db.prepare("SELECT changes() AS n").get()?.["n"] === 1)
        return point;
      return undefined;
    });
    access.revoke(journal, poll, "registrar");
    assert.fail("missed withdrawal commit");
  });
}

function interruption(path: string, suffix: string, point: string, commits: number) {
  const decision = provision(path);
  reopen(path, decision, (access, journal) => {
    const live = bindPollAccess(access, journal, poll);
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), path, decision.id, path + suffix, point],
      { encoding: "utf8", timeout: 30000 },
    );
    assert.ifError(child.error);
    assert.equal(child.signal, "SIGKILL", child.stderr);
    assert.equal(child.stdout, point);
    // Already-open handles also have to recheck the independent decision.
    if (commits === 1) assert.throws(() => live.active("registrar"), mismatch);
  });
  if (commits === 1) {
    // Only the independent decision survived. Both mirrors still agree.
    assert.throws(() => openAccessCheckpoint(path + ".access", false, decision), mismatch);
    return;
  }
  reopen(path, decision, (access, journal) => {
    if (commits === 2) {
      // The checkpoint had also committed. Never repair the old journal by retrying.
      assert.throws(() => bindPollAccess(access, journal, poll), /role-rollback/);
      assert.throws(() => access.revoke(journal, poll, "registrar"), /role-rollback/);
      assert.equal(journal.snapshot(poll).serial, 0);
    } else {
      const live = bindPollAccess(access, journal, poll);
      assert.equal(live.active("registrar"), commits === 0);
      assert(live.active("operator"));
      assert.equal(live.serial(), Number(commits === 3));
    }
  });
}

const [, , path, id, file, point] = process.argv;
if (path && id && file && point) interrupt(path, id, file, point);
else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-withdrawal-")));
  try {
    await handoff(join(dir, "bound"));
    for (const role of ["registrar", "operator"] as const) rollback(join(dir, role), role);
    for (const [index, suffix] of [".independent", ".access", ""].entries()) {
      interruption(join(dir, "before-" + index), suffix, "before", index);
      interruption(join(dir, "after-" + index), suffix, "after", index + 1);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("Role withdrawals survived joint mirror rollback and six interrupted commits.");
}
