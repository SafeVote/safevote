import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parentPort, Worker } from "node:worker_threads";
import {
  openApprovalStore,
  type ApprovalStore,
  type PollBinding,
  type PollDirectory,
} from "../remote/organizer/approval-store.ts";
import type { EnrollmentScope } from "../remote/format2/enrollment-proof.ts";

const scope = { definition: "ab".repeat(32), roll: "cd".repeat(32), code: "ef".repeat(32) };
const first = Buffer.alloc(32).toString("base64url");
const second = Buffer.alloc(32, 1).toString("base64url");
const id = "Town_01-2026";
const changed = { ...scope, roll: "01".repeat(32) };

function mismatch(db: ApprovalStore, key: string, reference: string, pins: EnrollmentScope) {
  for (const op of ["stage", "approve", "approved"] as const)
    assert.throws(() => db[op](key, reference, pins), /approval-mismatch/);
}

function restart(path: string) {
  const db = openApprovalStore(path);
  const other = openApprovalStore(path);
  try {
    assert.throws(() => db.approve(id, first, scope), /approval-mismatch/);
    assert.throws(() => other.approved(id, first, scope), /approval-mismatch/);
    db.stage(id, first, scope);
    other.stage(id, first, { ...scope });
    assert.equal(other.approved(id, first, scope), false);
    mismatch(other, id, second, scope);
    for (const field of ["definition", "roll", "code"] as const)
      mismatch(other, id, first, { ...scope, [field]: "00".repeat(32) });
    assert.equal(db.approved(id, first, scope), false);
    other.stage("other", second, changed);
    mismatch(db, "other", first, changed);
    mismatch(db, "other", second, scope);
    assert.equal(other.approved("other", second, changed), false);
  } finally {
    db.close();
    other.close();
  }
  const reopened = openApprovalStore(path);
  try {
    assert.equal(reopened.approved(id, first, scope), false);
    mismatch(reopened, id, second, scope);
    mismatch(reopened, id, first, changed);
    reopened.approve(id, first, scope);
    assert.equal(reopened.approved("other", second, changed), false);
  } finally {
    reopened.close();
  }
  const final = openApprovalStore(path);
  try {
    assert.equal(final.approved(id, first, scope), true);
    final.approve(id, first, scope);
    final.stage(id, first, scope);
    mismatch(final, id, second, scope);
    mismatch(final, id, first, changed);
    assert.equal(final.approved(id, first, scope), true);
    assert.equal(final.approved("other", second, changed), false);
  } finally {
    final.close();
  }
}

function malformed(path: string) {
  const db = openApprovalStore(path);
  try {
    // Nonzero discarded base64 bits decode to the right bytes but are not canonical.
    const alternate = first.slice(0, -1) + "B";
    assert.deepEqual(Buffer.from(alternate, "base64url"), Buffer.from(first, "base64url"));
    for (const op of ["stage", "approve", "approved"] as const) {
      for (const bad of ["", "x".repeat(81), "a/b", " a", "a\0b", "é"])
        assert.throws(() => db[op](bad, first, scope), /invalid-approval/);
      for (const bad of ["", first + "=", alternate, first.slice(1), "+".repeat(43)])
        assert.throws(() => db[op](id, bad, scope), /invalid-approval/);
      for (const field of ["definition", "roll", "code"] as const)
        for (const bad of [
          "",
          "a".repeat(63),
          "a".repeat(65),
          "G".repeat(64),
          scope[field].toUpperCase(),
        ])
          assert.throws(() => db[op](id, first, { ...scope, [field]: bad }), /invalid-approval/);
    }
    assert.throws(() => db.approved(id, first, scope), /approval-mismatch/);
    db.stage("x".repeat(80), first, scope);
  } finally {
    db.close();
  }
}

const third = Buffer.alloc(32, 2).toString("base64url");
const fourth = Buffer.alloc(32, 3).toString("base64url");
const initial = {
  registrar: first,
  operator: second,
  serial: 0,
  registrarSuccessor: null,
  operatorSuccessor: null,
};
const poll: PollBinding = {
  id,
  scope,
  issuer: "http://localhost:8080",
  registrar: first,
  operator: second,
  body: Buffer.of(1, 0, 2),
  credential: Buffer.of(3, 0, 4),
};
const roles = ["registrar", "operator"] as const;

function refused(db: PollDirectory, binding: PollBinding, error = /approval-mismatch/) {
  assert.throws(() => db.bindPoll(binding), error);
  assert.throws(() => db.snapshot(binding), error);
  assert.throws(() => db.change(binding, initial, "registrar", null), error);
  for (const role of roles) {
    assert.throws(() => db.active(binding, role), error);
    assert.throws(() => db.revoke(binding, role), error);
  }
}

function pollRestart(path: string) {
  assert.throws(() => openApprovalStore(path, false), /ENOENT/);
  const db = openApprovalStore(path);
  const other = openApprovalStore(path, false);
  try {
    refused(db, poll);
    db.stage(id, first, scope);
    refused(other, poll);
    db.approve(id, first, scope);
    for (const role of roles) {
      assert.throws(() => other.active(poll, role), /approval-mismatch/);
      assert.throws(() => other.revoke(poll, role), /approval-mismatch/);
    }

    // Validate before the first insert. None of these attempts may occupy the slot.
    for (const field of roles)
      for (const bad of ["", first + "=", first.slice(0, -1) + "B", "+".repeat(43)])
        refused(db, { ...poll, [field]: bad }, /invalid-approval/);
    refused(db, { ...poll, operator: first }, /invalid-approval/);
    for (const issuer of [
      "",
      "http://example.org",
      "https://user@example.org",
      "https://example.org/",
      "https://EXAMPLE.org",
      "http://localhost:8080/path",
    ])
      refused(db, { ...poll, issuer }, /invalid-approval/);
    for (const field of ["body", "credential"] as const)
      for (const bytes of [Buffer.alloc(0), Buffer.alloc((1 << 20) + 1), "not-bytes"])
        refused(db, { ...poll, [field]: bytes }, /invalid-approval/);
    refused(db, { ...poll, id: "x/y" }, /invalid-approval/);
    refused(db, { ...poll, scope: { ...scope, roll: "bad" } }, /invalid-approval/);

    const copy = structuredClone(poll);
    db.bindPoll(copy);
    copy.body.fill(0);
    copy.credential.fill(0);
    other.bindPoll(poll);
    for (const difference of [
      { id: "missing" },
      { issuer: "https://example.org" },
      { registrar: third },
      { operator: third },
      { body: Buffer.of(1, 0, 3) },
      { credential: Buffer.of(3, 0, 5) },
    ])
      refused(other, { ...poll, ...difference });
    for (const field of ["definition", "roll", "code"] as const)
      refused(other, { ...poll, scope: { ...scope, [field]: "00".repeat(32) } });
    for (const operation of ["active", "revoke"] as const) {
      // @ts-expect-error A JavaScript caller may pass an unknown role.
      assert.throws(() => db[operation](poll, "reviewer"), /invalid-approval/);
    }
    for (const role of roles) assert.equal(db.active(poll, role), true);

    const separate = {
      ...poll,
      id: "separate",
      issuer: "https://example.org",
      body: Buffer.alloc(1 << 20),
      credential: Buffer.alloc(1 << 20),
    };
    db.stage(separate.id, first, scope);
    db.approve(separate.id, first, scope);
    db.bindPoll(separate);
    other.revoke(poll, "registrar");
    db.revoke(poll, "registrar");
    db.bindPoll(poll);
    assert.equal(other.active(poll, "registrar"), false);
    assert.equal(other.active(poll, "operator"), true);
    other.revoke(separate, "operator");
    assert.equal(db.active(separate, "registrar"), true);
    assert.equal(db.active(separate, "operator"), false);
  } finally {
    other.close();
    db.close();
  }
  const reopened = openApprovalStore(path, false);
  try {
    reopened.approve(id, first, scope);
    reopened.bindPoll(poll);
    assert.equal(reopened.active(poll, "registrar"), false);
    assert.equal(reopened.active(poll, "operator"), true);
    reopened.revoke(poll, "operator");
  } finally {
    reopened.close();
  }
  const final = openApprovalStore(path);
  try {
    final.bindPoll(poll);
    for (const role of roles) assert.equal(final.active(poll, role), false);
  } finally {
    final.close();
  }
}

function upgrade(path: string, version: 1 | 2) {
  // An approval-only journal predates poll assignments. Reopening a running
  // poll must never create its missing directory as a side effect.
  const old = new DatabaseSync(path);
  try {
    old.exec(`
      PRAGMA application_id=0x53564150;
      PRAGMA user_version=1;
      CREATE TABLE approvals (
        id TEXT PRIMARY KEY, reference TEXT NOT NULL, definition TEXT NOT NULL,
        roll TEXT NOT NULL, code TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0 CHECK(approved IN (0,1))
      ) STRICT;
    `);
    const insert = old.prepare("INSERT INTO approvals VALUES(?,?,?,?,?,?)");
    insert.run(id, first, scope.definition, scope.roll, scope.code, 1);
    insert.run("pending", first, scope.definition, scope.roll, scope.code, 0);
    if (version === 2) {
      old.exec(`
        ALTER TABLE approvals ADD COLUMN poll_bound INTEGER NOT NULL DEFAULT 0 CHECK(poll_bound IN (0,1));
        UPDATE approvals SET poll_bound=1 WHERE approved=1;
        CREATE TABLE poll_bindings (
          id TEXT PRIMARY KEY REFERENCES approvals(id),
          registrar TEXT NOT NULL, definition TEXT NOT NULL, roll TEXT NOT NULL, code TEXT NOT NULL,
          issuer TEXT NOT NULL, operator TEXT NOT NULL CHECK(operator <> registrar),
          body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 1048576),
          credential BLOB NOT NULL CHECK(length(credential) BETWEEN 1 AND 1048576),
          registrar_revoked INTEGER NOT NULL DEFAULT 0 CHECK(registrar_revoked IN (0,1)),
          operator_revoked INTEGER NOT NULL DEFAULT 0 CHECK(operator_revoked IN (0,1))
        ) STRICT;
        PRAGMA user_version=2;
      `);
      old
        .prepare("INSERT INTO poll_bindings VALUES(?,?,?,?,?,?,?,?,?,1,0)")
        .run(
          id,
          first,
          scope.definition,
          scope.roll,
          scope.code,
          poll.issuer,
          second,
          poll.body,
          poll.credential,
        );
    }
  } finally {
    old.close();
  }
  if (version === 1) assert.throws(() => openApprovalStore(path, false), /wrong-approval-store/);
  const db = openApprovalStore(path, version === 1);
  try {
    assert.equal(db.approved(id, first, scope), true);
    assert.equal(db.approved("pending", first, scope), false);
    assert.throws(
      () => db.claimEnrollment(id, first, scope, Buffer.alloc(32, 1)),
      /enrollment-unavailable/,
    );
    refused(db, { ...poll, id: "pending" });
    db.bindPoll(poll);
    const state = db.snapshot(poll);
    if (version === 1) assert.deepEqual(state, initial);
    else {
      assert.deepEqual(state, { ...initial, registrar: null, serial: 1 });
      db.change(poll, state, "registrar", third);
      assert.equal(db.snapshot(poll).registrar, third);
    }
  } finally {
    db.close();
  }
}

function damagedPoll(path: string) {
  const db = openApprovalStore(path);
  const raw = new DatabaseSync(path);
  try {
    db.stage(id, first, scope);
    db.approve(id, first, scope);
    db.bindPoll(poll);
    db.revoke(poll, "registrar");
    raw.exec("PRAGMA ignore_check_constraints=ON");
    for (const [field, bad, original] of [
      ["approvals SET approved", "0", "1"],
      ["approvals SET poll_bound", "0", "1"],
      ["poll_bindings SET registrar_revoked", "2", "1"],
      ["poll_bindings SET operator_revoked", "-1", "0"],
      ["poll_bindings SET registrar_retired", "1", "0"],
      ["poll_bindings SET operator_retired", "-1", "0"],
      ["poll_bindings SET registrar_successor", `'${third}' || char(0) || 'tail'`, "NULL"],
      ["poll_bindings SET registrar_successor", "'bad'", "NULL"],
      ["poll_bindings SET registrar_successor", `'${first}'`, "NULL"],
      ["poll_bindings SET registrar_successor", `'${second}'`, "NULL"],
      ["poll_bindings SET operator_successor", `'${third}'`, "NULL"],
      ["poll_bindings SET body", "x'010003'", "x'010002'"],
    ] as const) {
      raw.exec(`UPDATE ${field}=${bad}`);
      refused(db, poll);
      raw.exec(`UPDATE ${field}=${original}`);
      assert.equal(db.active(poll, "registrar"), false);
      assert.equal(db.active(poll, "operator"), true);
    }
    // Losing a bound row must never turn an exact retry into a new grant.
    raw.exec("DELETE FROM poll_bindings");
    refused(db, poll);
    raw.exec("DROP TABLE poll_bindings");
  } finally {
    raw.close();
    db.close();
  }
  assert.throws(() => openApprovalStore(path), /wrong-approval-store/);
}

// Both workers open independent connections before either starts writing.
async function compete(path: string, jobs: [string, string][]) {
  const workers = jobs.map(
    ([action, reference]) =>
      new Worker(new URL(import.meta.url), { argv: [path, action, reference] }),
  );
  try {
    let ready = 0;
    return await Promise.all(
      workers.map(
        (worker) =>
          new Promise<string>((resolve, reject) => {
            worker.once("error", reject);
            worker.once("exit", () => reject(Error("worker exited before replying")));
            worker.on("message", (reply: unknown) => {
              if (reply === "ready") {
                if (++ready === workers.length)
                  for (const peer of workers) peer.postMessage("start", []);
              } else if (typeof reply === "string") resolve(reply);
              else reject(Error("invalid reply"));
            });
          }),
      ),
    );
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
}

async function race(path: string) {
  const replies = await compete(path, [
    ["stage", first],
    ["stage", second],
  ]);
  assert.deepEqual(replies.toSorted(), ["approval-mismatch", "ok"]);
  const [winner, loser] =
    replies[0] === "ok" ? ([first, second] as const) : ([second, first] as const);
  const db = openApprovalStore(path);
  try {
    mismatch(db, id, loser, scope);
    assert.equal(db.approved(id, winner, scope), false);
    db.approve(id, winner, scope);
    assert.equal(db.approved(id, winner, scope), true);
  } finally {
    db.close();
  }
}

async function pollRace(path: string) {
  const db = openApprovalStore(path);
  try {
    db.stage(id, first, scope);
    db.approve(id, first, scope);
    const replies = await compete(path, [
      ["bind", second],
      ["bind", third],
    ]);
    assert.deepEqual(replies.toSorted(), ["approval-mismatch", "ok"]);
    const operator = replies[0] === "ok" ? second : third;
    const winner = { ...poll, operator };
    refused(db, { ...poll, operator: operator === second ? third : second });
    assert.equal(db.active(winner, "operator"), true);
    assert.deepEqual(
      await compete(path, [
        ["bind", operator],
        ["revoke", operator],
      ]),
      ["ok", "ok"],
    );
    assert.equal(db.active(winner, "operator"), false);
    assert.equal(db.active(winner, "registrar"), true);
  } finally {
    db.close();
  }
}

async function successionRace(path: string) {
  const db = openApprovalStore(path);
  try {
    db.stage(id, first, scope);
    db.approve(id, first, scope);
    db.bindPoll(poll);
    assert.deepEqual(db.snapshot(poll), initial);
    // @ts-expect-error A JavaScript writer must still supply a complete prior.
    assert.throws(() => db.change(poll, null, "registrar", null), /approval-mismatch/);
    // @ts-expect-error A JavaScript writer may supply an unknown role.
    assert.throws(() => db.change(poll, initial, "reviewer", null), /invalid-succession/);
    assert.throws(() => db.change(poll, initial, "registrar", third), /invalid-succession/);
    db.change(poll, initial, "registrar", null);
    // The other role is unchanged, but its writer must still refresh the prior.
    assert.throws(() => db.change(poll, initial, "operator", null), /approval-mismatch/);
    const withdrawn = db.snapshot(poll);
    assert.deepEqual(withdrawn, { ...initial, registrar: null, serial: 1 });
    for (const bad of [first, second, "bad", null])
      assert.throws(() => db.change(poll, withdrawn, "registrar", bad), /invalid-succession/);

    const replies = await compete(path, [
      ["appoint", third],
      ["appoint", fourth],
    ]);
    assert.deepEqual(replies.toSorted(), ["approval-mismatch", "ok"]);
    const [winner, loser] =
      replies[0] === "ok" ? ([third, fourth] as const) : ([fourth, third] as const);
    const current = db.snapshot(poll);
    assert.deepEqual(current, {
      ...initial,
      registrar: winner,
      registrarSuccessor: winner,
      serial: 2,
    });
    const fork = { ...current, registrar: loser, registrarSuccessor: loser };
    assert.throws(() => db.change(poll, fork, "operator", null), /approval-mismatch/);
    db.bindPoll(poll);
    assert.equal(db.active(poll, "registrar"), true);
    db.revoke(poll, "registrar");
    db.revoke(poll, "registrar");
    assert.equal(db.active(poll, "registrar"), false);
    const retired = db.snapshot(poll);
    assert.deepEqual(retired, { ...current, registrar: null, serial: 3 });
    assert.throws(() => db.change(poll, retired, "registrar", loser), /invalid-succession/);
    db.change(poll, retired, "operator", null);
    const prior = db.snapshot(poll);
    assert.throws(() => db.change(poll, prior, "operator", winner), /invalid-succession/);
    db.change(poll, prior, "operator", loser);
  } finally {
    db.close();
  }
  const reopened = openApprovalStore(path, false);
  try {
    const restored = reopened.snapshot(poll);
    assert.equal(restored.serial, 5);
    assert.equal(restored.registrar, null);
    assert(restored.operator && restored.operator === restored.operatorSuccessor);
    assert.deepEqual(
      new Set([restored.registrarSuccessor, restored.operator]),
      new Set([third, fourth]),
    );
    reopened.change(poll, restored, "operator", null);
    assert.deepEqual(reopened.snapshot(poll), { ...restored, operator: null, serial: 6 });
  } finally {
    reopened.close();
  }
}

const channel = parentPort;
if (channel) {
  const [, , path, action, reference] = process.argv;
  assert(path && reference);
  const db = openApprovalStore(path);
  const prior = action === "appoint" ? db.snapshot(poll) : undefined;
  channel.once("message", () => {
    let reply = "ok";
    try {
      if (action === "stage") db.stage(id, reference, scope);
      else if (action === "bind") db.bindPoll({ ...poll, operator: reference });
      else if (action === "revoke") db.revoke({ ...poll, operator: reference }, "operator");
      else if (action === "appoint" && prior) db.change(poll, prior, "registrar", reference);
      else assert.fail("unexpected worker action");
    } catch (error) {
      assert(error instanceof Error && error.message === "approval-mismatch");
      reply = error.message;
    } finally {
      db.close();
    }
    channel.postMessage(reply, []);
  });
  channel.postMessage("ready", []);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-approval-"));
  try {
    const path = join(dir, "journal.sqlite");
    malformed(path);
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o077, 0);
    restart(path);
    await race(join(dir, "race.sqlite"));
    pollRestart(join(dir, "poll.sqlite"));
    await pollRace(join(dir, "poll-race.sqlite"));
    await successionRace(join(dir, "succession.sqlite"));
    upgrade(join(dir, "upgrade.sqlite"), 1);
    upgrade(join(dir, "upgrade-v2.sqlite"), 2);
    damagedPoll(join(dir, "damaged.sqlite"));
    const foreignPath = join(dir, "foreign.sqlite");
    const foreign = new DatabaseSync(foreignPath);
    foreign.exec("CREATE TABLE other (id INTEGER PRIMARY KEY)");
    foreign.close();
    assert.throws(() => openApprovalStore(foreignPath), /wrong-approval-store/);
    console.log(
      "Organizer approvals, role succession and revocation survived upgrades, restarts and competing writers.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
