import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parentPort, Worker } from "node:worker_threads";
import { openApprovalStore, type ApprovalStore } from "../remote/organizer/approval-store.ts";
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

// Both workers open independent connections before either starts writing.
async function race(path: string) {
  const workers = [first, second].map(
    (reference) => new Worker(new URL(import.meta.url), { argv: [path, reference] }),
  );
  try {
    let ready = 0;
    const replies = await Promise.all(
      workers.map(
        (worker) =>
          new Promise<string>((resolve, reject) => {
            worker.once("error", reject);
            worker.once("exit", () => reject(Error("worker exited before staging")));
            worker.on("message", (reply: unknown) => {
              if (reply === "ready") {
                if (++ready === workers.length)
                  for (const peer of workers) peer.postMessage("stage", []);
              } else if (typeof reply === "string") resolve(reply);
              else reject(Error("invalid reply"));
            });
          }),
      ),
    );
    assert.deepEqual(replies.toSorted(), ["approval-mismatch", "staged"]);
    const [winner, loser] =
      replies[0] === "staged" ? ([first, second] as const) : ([second, first] as const);
    const db = openApprovalStore(path);
    try {
      mismatch(db, id, loser, scope);
      assert.equal(db.approved(id, winner, scope), false);
      db.approve(id, winner, scope);
      assert.equal(db.approved(id, winner, scope), true);
    } finally {
      db.close();
    }
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
}

const channel = parentPort;
if (channel) {
  const [, , path, reference] = process.argv;
  assert(path && reference);
  const db = openApprovalStore(path);
  channel.once("message", () => {
    let reply = "staged";
    try {
      db.stage(id, reference, scope);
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
    const foreignPath = join(dir, "foreign.sqlite");
    const foreign = new DatabaseSync(foreignPath);
    foreign.exec("CREATE TABLE other (id INTEGER PRIMARY KEY)");
    foreign.close();
    assert.throws(() => openApprovalStore(foreignPath), /wrong-approval-store/);
    console.log(
      "Organizer approvals survived restart, rejected changed bindings and selected one concurrent proposal.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
