import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { pollAccess } from "../remote/organizer/management.ts";
import { bindPollAccess } from "../remote/organizer/poll-access.ts";

const roles = ["registrar", "operator"] as const;
const poll: PollBinding = {
  id: "sample",
  issuer: "http://localhost:9090",
  registrar: Buffer.alloc(32, 1).toString("base64url"),
  operator: Buffer.alloc(32, 2).toString("base64url"),
  scope: { definition: "12".repeat(32), roll: "34".repeat(32), code: "56".repeat(32) },
  body: Buffer.of(1, 0, 2),
  credential: Buffer.of(3, 0, 4),
};
const other = Buffer.alloc(32, 3).toString("base64url");
const mismatch = /access-checkpoint-mismatch/;

function createOnce(path: string) {
  assert.throws(() => openAccessCheckpoint(path, false), { code: "ENOENT" });
  writeFileSync(path, "");
  assert.throws(() => openAccessCheckpoint(path, true), { code: "EEXIST" });
  assert.throws(() => openAccessCheckpoint(path, false), /wrong-access-checkpoint/);
  assert.equal(statSync(path).size, 0);
  rmSync(path);

  const checkpoint = openAccessCheckpoint(path, true);
  try {
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o077, 0);
    assert.throws(() => openAccessCheckpoint(path, true), { code: "EEXIST" });
    for (const role of roles) {
      assert.throws(() => checkpoint.revoked(poll, role), mismatch);
      assert.throws(() => checkpoint.revoke(poll, role), mismatch);
    }
    assert.throws(
      () => checkpoint.initialize({ ...poll, operator: poll.registrar }),
      /invalid-access-checkpoint/,
    );
    const original = structuredClone(poll);
    checkpoint.initialize(original);
    original.body.fill(0);
    original.credential.fill(0);
    assert.throws(() => checkpoint.initialize(poll), mismatch);

    for (const difference of [
      { id: "different" },
      { issuer: "https://organizer.example" },
      { registrar: other },
      { operator: other },
      { registrar: poll.operator, operator: poll.registrar },
      ...["definition", "roll", "code"].map((field) => ({
        scope: { ...poll.scope, [field]: "00".repeat(32) },
      })),
      { body: Buffer.of(1, 0, 3) },
      { credential: Buffer.of(3, 0, 5) },
    ]) {
      const changed = { ...poll, ...difference };
      assert.throws(() => checkpoint.initialize(changed), mismatch);
      for (const role of roles) {
        assert.throws(() => checkpoint.revoked(changed, role), mismatch);
        assert.throws(() => checkpoint.revoke(changed, role), mismatch);
      }
    }
    for (const method of ["revoked", "revoke"] as const) {
      // @ts-expect-error A JavaScript caller may pass an unknown role.
      assert.throws(() => checkpoint[method](poll, "viewer"), /invalid-access-checkpoint/);
    }
    for (const role of roles) assert.equal(checkpoint.revoked(poll, role), false);
  } finally {
    checkpoint.close();
  }
}

// Close both databases before copying the journal. Each reopening has a new
// supervisor, so only the separate checkpoint remembers a withdrawn role.
function rollback(dir: string) {
  const journal = join(dir, "approvals.sqlite");
  const snapshot = join(dir, "before.sqlite");
  const current = join(dir, "after.sqlite");
  const path = join(dir, "access.sqlite");
  createOnce(path);
  const initial = openApprovalStore(journal);
  try {
    initial.stage(poll.id, poll.registrar, poll.scope);
    initial.approve(poll.id, poll.registrar, poll.scope);
    initial.bindPoll(poll);
  } finally {
    initial.close();
  }
  copyFileSync(journal, snapshot);

  function reopen(
    check: (
      db: ReturnType<typeof openApprovalStore>,
      access: ReturnType<typeof pollAccess>,
    ) => void,
  ) {
    const db = openApprovalStore(journal, false);
    const checkpoint = openAccessCheckpoint(path, false);
    try {
      assert.throws(() => checkpoint.initialize(poll), mismatch);
      check(db, pollAccess(checkpoint));
    } finally {
      checkpoint.close();
      db.close();
    }
  }

  reopen((db, access) => {
    for (const role of roles) assert.equal(access.active(db, poll, role), true);
    access.revoke(db, poll, "registrar");
    access.revoke(db, poll, "registrar");
    assert.equal(access.active(db, poll, "registrar"), false);
    assert.equal(access.active(db, poll, "operator"), true);
  });
  copyFileSync(journal, current);
  copyFileSync(snapshot, journal);
  reopen((db, access) => {
    assert.equal(db.active(poll, "registrar"), true);
    assert.throws(() => access.revoke(db, poll, "registrar"), /role-rollback/);
    assert.throws(() => access.active(db, poll, "registrar"), /role-rollback/);
    assert.equal(db.active(poll, "registrar"), true);
    // Both assignments share one serial. A disagreement blocks the entire pair.
    assert.throws(() => access.active(db, poll, "operator"), /role-rollback/);

    // The reverse disagreement (journal alone records a withdrawal) also
    // blocks use and must not be silently repaired by another withdrawal.
    db.revoke(poll, "operator");
    assert.throws(() => access.active(db, poll, "operator"), /role-rollback/);
    assert.throws(() => access.revoke(db, poll, "operator"), /role-rollback/);
  });

  copyFileSync(current, journal);
  reopen((db, access) => {
    assert.equal(access.active(db, poll, "registrar"), false);
    assert.equal(access.active(db, poll, "operator"), true);
    access.revoke(db, poll, "operator");
    access.revoke(db, poll, "operator");
  });
  reopen((db, access) => {
    for (const role of roles) assert.equal(access.active(db, poll, role), false);
  });
  const final = openAccessCheckpoint(path, false);
  try {
    for (const role of roles) {
      assert.equal(final.revoked(poll, role), true);
      final.revoke(poll, role);
      assert.equal(final.revoked(poll, role), true);
    }
  } finally {
    final.close();
  }

  retiredFork(snapshot, dir);
  interruptedWrite(snapshot, join(dir, "interrupted.sqlite"), null);
  interruptedWrite(snapshot, join(dir, "interrupted-assignment.sqlite"), other);
  liveSupervisor(journal, path);
}

// Two valid stopped copies agree on the original approval, current holders
// and serial. Only the identity of a retired successor distinguishes them.
function retiredFork(initial: string, dir: string) {
  function retire(name: string, successor: string) {
    const journal = join(dir, name + ".sqlite");
    const path = journal + ".access";
    copyFileSync(initial, journal);
    const db = openApprovalStore(journal, false);
    const checkpoint = openAccessCheckpoint(path, true);
    try {
      checkpoint.initialize(poll);
      const access = pollAccess(checkpoint);
      access.revoke(db, poll, "operator");
      access.assign(db, poll, access.snapshot(db, poll), "operator", successor);
      access.revoke(db, poll, "operator");
      assert.equal(access.snapshot(db, poll).serial, 3);
    } finally {
      db.close();
      checkpoint.close();
    }
    return { journal, path };
  }
  const current = retire("current", other);
  const fork = retire("fork", Buffer.alloc(32, 4).toString("base64url"));
  const checkpoint = openAccessCheckpoint(current.path, false);
  const db = openApprovalStore(fork.journal, false);
  const access = pollAccess(checkpoint);
  try {
    const held = checkpoint.snapshot(poll);
    const local = db.snapshot(poll);
    assert.notEqual(held.operatorSuccessor, local.operatorSuccessor);
    assert.deepEqual(held, { ...local, operatorSuccessor: other });
    assert.throws(() => bindPollAccess(access, db, poll), /role-rollback/);
    assert.throws(() => access.revoke(db, poll, "registrar"), /role-rollback/);
    assert.deepEqual(checkpoint.snapshot(poll), held);
    assert.deepEqual(db.snapshot(poll), local);
    const matching = openApprovalStore(current.journal, false);
    try {
      const live = bindPollAccess(access, matching, poll);
      assert.equal(live.active("operator"), false);
      assert.equal(live.active("registrar"), true);
    } finally {
      matching.close();
    }
  } finally {
    db.close();
    checkpoint.close();
  }
}

// Model simultaneous restoration while the supervisor still remembers both
// withdrawals. The files agree, so only that memory can prevent reactivation.
function liveSupervisor(journal: string, path: string) {
  const checkpoint = openAccessCheckpoint(path, false);
  const db = openApprovalStore(journal, false);
  const access = pollAccess(checkpoint);
  try {
    for (const role of roles) assert.equal(access.active(db, poll, role), false);
    const remembered = access.snapshot(db, poll);
    assert.equal(remembered.serial, 2);
    assert(Object.isFrozen(remembered));
    const supplied = {
      ...remembered,
      registrar: poll.registrar,
      operator: other,
      operatorSuccessor: other,
    };
    function rewriteBoth(set: string) {
      for (const [file, table] of [
        [journal, "poll_bindings"],
        [path, "access_checkpoint"],
      ] as const) {
        const raw = new DatabaseSync(file);
        try {
          raw.exec("UPDATE " + table + " SET " + set);
        } finally {
          raw.close();
        }
      }
    }
    // A different history can have the same serial or a higher one while
    // bringing back an original account that was already withdrawn.
    rewriteBoth("registrar_revoked=0, operator_successor='" + other + "'");
    assert.deepEqual(db.snapshot(poll), supplied);
    assert.deepEqual(checkpoint.snapshot(poll), supplied);
    assert.throws(() => access.snapshot(db, poll), /role-rollback/);
    rewriteBoth("operator_retired=1");
    assert.equal(db.snapshot(poll).serial, 3);
    assert.throws(() => access.snapshot(db, poll), /role-rollback/);
    rewriteBoth("operator_revoked=0, operator_successor=NULL, operator_retired=0");
    for (const role of roles) {
      assert.equal(db.active(poll, role), true);
      assert.equal(checkpoint.revoked(poll, role), false);
      assert.throws(() => access.active(db, poll, role), /role-rollback/);
    }
  } finally {
    db.close();
    checkpoint.close();
  }
}

// The checkpoint must already contain the change when the journal
// write fails, even if the supervisor then exits.
function interruptedWrite(journal: string, path: string, next: string | null) {
  const checkpoint = openAccessCheckpoint(path, true);
  const db = openApprovalStore(journal, false);
  try {
    checkpoint.initialize(poll);
    const access = pollAccess(checkpoint);
    if (next !== null) access.revoke(db, poll, "operator");
    const prior = access.snapshot(db, poll);
    const failing = {
      ...db,
      change() {
        throw Error("journal-write-failed");
      },
    };
    assert.throws(
      () =>
        next === null
          ? access.revoke(failing, poll, "operator")
          : access.assign(failing, poll, prior, "operator", next),
      /journal-write-failed/,
    );
    assert.deepEqual(db.snapshot(poll), prior);
    assert.throws(() => access.snapshot(db, poll), /role-rollback/);
  } finally {
    db.close();
    checkpoint.close();
  }
  const recovered = openAccessCheckpoint(path, false);
  const reopened = openApprovalStore(journal, false);
  try {
    assert.equal(recovered.snapshot(poll).operator, next);
    assert.equal(recovered.revoked(poll, "registrar"), false);
    const access = pollAccess(recovered);
    assert.throws(() => access.snapshot(reopened, poll), /role-rollback/);
    assert.throws(() => access.revoke(reopened, poll, "operator"), /role-rollback/);
  } finally {
    reopened.close();
    recovered.close();
  }
}

function damaged(path: string) {
  const checkpoint = openAccessCheckpoint(path, true);
  const raw = new DatabaseSync(path);
  try {
    checkpoint.initialize(poll);
    checkpoint.revoke(poll, "registrar");
    raw.exec("PRAGMA ignore_check_constraints=ON");
    for (const sql of [
      "UPDATE access_checkpoint SET registrar_revoked=2",
      "UPDATE access_checkpoint SET registrar_revoked=1, operator_revoked=-1",
      "UPDATE access_checkpoint SET operator_revoked=0, registrar_retired=1",
      "UPDATE access_checkpoint SET registrar_retired=0, operator_successor='" + other + "'",
      "DELETE FROM access_checkpoint",
    ]) {
      raw.exec(sql);
      for (const role of roles) {
        assert.throws(() => checkpoint.revoked(poll, role), mismatch);
        assert.throws(() => checkpoint.revoke(poll, role), mismatch);
      }
      assert.throws(() => checkpoint.initialize(poll), mismatch);
      assert.throws(() => openAccessCheckpoint(path, false), mismatch);
    }
  } finally {
    raw.close();
    checkpoint.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-access-"));
try {
  rollback(dir);
  damaged(join(dir, "damaged.sqlite"));
  console.log(
    "Poll access checkpoints bind one election and detect journal rollback after reopen.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
