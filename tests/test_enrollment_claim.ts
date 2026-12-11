// The supervisor needs one durable claim before it can contact a device.
// Approval itself is deliberately repeatable. Claiming it is not.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parentPort, Worker } from "node:worker_threads";
import { openApprovalStore, type ApprovalStore } from "../remote/organizer/approval-store.ts";

const registrar = Buffer.alloc(32, 1).toString("base64url");
const other = Buffer.alloc(32, 2).toString("base64url");
const scope = { definition: "ab".repeat(32), roll: "cd".repeat(32), code: "ef".repeat(32) };
const fresh = { ...scope, code: "01".repeat(32) };
const challenge = Buffer.alloc(32, 3);
const next = Buffer.alloc(32, 4);
const unavailable = /enrollment-unavailable/;

function approve(db: ApprovalStore, id: string, pins = scope) {
  db.stage(id, registrar, pins);
  db.approve(id, registrar, pins);
}

function exercise(path: string) {
  const db = openApprovalStore(path);
  try {
    const claim = db.claimEnrollment.bind(db);
    assert.throws(() => claim("town", registrar, scope, challenge), unavailable);
    db.stage("town", registrar, scope);
    assert.throws(() => claim("town", registrar, scope, challenge), unavailable);
    db.approve("town", registrar, scope);
    assert.throws(() => claim("other", registrar, scope, challenge), unavailable);
    assert.throws(() => claim("town", other, scope, challenge), unavailable);
    for (const field of ["definition", "roll", "code"] as const) {
      const changed = { ...scope, [field]: "00".repeat(32) };
      assert.throws(() => claim("town", registrar, changed, challenge), unavailable);
    }
    assert.throws(() => claim("a/b", registrar, scope, challenge), /invalid-approval/);
    assert.throws(() => claim("town", registrar + "=", scope, challenge), /invalid-approval/);
    assert.throws(
      () => claim("town", registrar, { ...scope, roll: "" }, challenge),
      /invalid-approval/,
    );
    for (const bad of [Buffer.alloc(0), Buffer.alloc(31), Buffer.alloc(33), "x".repeat(32)]) {
      // @ts-expect-error Check the runtime type as well as the byte length.
      assert.throws(() => claim("town", registrar, scope, bad), /invalid-challenge/);
    }
    const bytes = Uint8Array.from(challenge);
    assert.equal(claim("town", registrar, scope, bytes), true);
    bytes.fill(0);
  } finally {
    db.close();
  }

  const reopened = openApprovalStore(path, false);
  try {
    const claim = reopened.claimEnrollment.bind(reopened);
    approve(reopened, "town");
    assert.equal(reopened.approved("town", registrar, scope), true);
    for (const bytes of [challenge, next])
      assert.throws(() => claim("town", registrar, scope, bytes), unavailable);
    approve(reopened, "alias");
    assert.throws(() => claim("alias", registrar, scope, next), unavailable);
    const changed = { ...scope, roll: "11".repeat(32) };
    reopened.stage("changed", other, changed);
    reopened.approve("changed", other, changed);
    assert.throws(() => claim("changed", other, changed, next), unavailable);
    approve(reopened, "fresh", fresh);
    assert.throws(() => claim("fresh", registrar, fresh, challenge), unavailable);
    assert.equal(claim("fresh", registrar, fresh, next), true);

    // A poll can already be bound even when the journal holds no challenge.
    const bound = { ...scope, code: "02".repeat(32) };
    approve(reopened, "bound", bound);
    reopened.bindPoll({
      id: "bound",
      registrar,
      operator: other,
      scope: bound,
      issuer: "https://example.org",
      body: Buffer.of(1),
      credential: Buffer.of(2),
    });
    approve(reopened, "second", bound);
    for (const id of ["bound", "second"])
      assert.throws(() => claim(id, registrar, bound, Buffer.alloc(32, 5)), unavailable);
  } finally {
    reopened.close();
  }
}

function restoreLegacySchema(path: string, version: 3 | 4) {
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec(`
      DROP INDEX enrollment_roster;
      ALTER TABLE approvals DROP COLUMN roster_signature;
      ALTER TABLE approvals DROP COLUMN roster_statement;
      ALTER TABLE approvals DROP COLUMN roster_revision;
      ALTER TABLE approvals DROP COLUMN roster_digest;
      ALTER TABLE approvals DROP COLUMN roster_reference;
      ALTER TABLE approvals DROP COLUMN roster_issuer;
      ALTER TABLE approvals DROP COLUMN roster_signed;
      PRAGMA user_version=4;
    `);
    if (version === 4) return;
    legacy.exec(`
      DROP INDEX enrollment_challenge;
      DROP INDEX enrollment_code;
      ALTER TABLE approvals DROP COLUMN challenge;
      ALTER TABLE approvals DROP COLUMN enrollment_open;
      PRAGMA user_version=3;
    `);
    const insert = legacy.prepare(
      "INSERT INTO approvals(id,reference,definition,roll,code,approved) VALUES(?,?,?,?,?,?)",
    );
    insert.run("approved", registrar, scope.definition, scope.roll, scope.code, 1);
    insert.run("pending", registrar, scope.definition, scope.roll, "02".repeat(32), 0);
  } finally {
    legacy.close();
  }
}

function upgrade(path: string) {
  // Version 3 lacks an enrollment journal. Historical rows must stay spent.
  openApprovalStore(path).close();
  restoreLegacySchema(path, 3);
  const db = openApprovalStore(path, false);
  try {
    const pending = { ...scope, code: "02".repeat(32) };
    assert.equal(db.approved("approved", registrar, scope), true);
    assert.equal(db.approved("pending", registrar, pending), false);
    for (const [id, pins] of [
      ["approved", scope],
      ["pending", pending],
      ["alias", scope],
    ] as const) {
      approve(db, id, pins);
      assert.throws(() => db.claimEnrollment(id, registrar, pins, challenge), unavailable);
    }
    approve(db, "fresh", fresh);
    assert.equal(db.claimEnrollment("fresh", registrar, fresh, challenge), true);
  } finally {
    db.close();
  }
}

function upgradeClaims(path: string) {
  // Version 4 already knows which challenges were spent. Preserve both
  // that record and the eligibility of an approved, unclaimed proposal.
  const old = openApprovalStore(path);
  try {
    approve(old, "spent");
    approve(old, "ready", fresh);
    assert.equal(old.claimEnrollment("spent", registrar, scope, challenge), true);
  } finally {
    old.close();
  }
  restoreLegacySchema(path, 4);
  const db = openApprovalStore(path, false);
  try {
    assert.throws(() => db.claimEnrollment("spent", registrar, scope, next), unavailable);
    assert.throws(() => db.claimEnrollment("ready", registrar, fresh, challenge), unavailable);
    assert.equal(db.claimEnrollment("ready", registrar, fresh, next), true);
  } finally {
    db.close();
  }
}

// Wait for independent connections to open before releasing either claimant.
async function race(path: string, id: string, pins: typeof scope, bytes: Buffer) {
  const db = openApprovalStore(path);
  try {
    approve(db, "town");
    approve(db, id, pins);
  } finally {
    db.close();
  }
  const workers = [
    ["town", scope.code, challenge.toString("hex")],
    [id, pins.code, bytes.toString("hex")],
  ].map((args) => new Worker(new URL(import.meta.url), { argv: [path, ...args] }));
  try {
    let ready = 0;
    const results = await Promise.all(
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
              else reject(Error("invalid worker reply"));
            });
          }),
      ),
    );
    assert.deepEqual(results.toSorted(), ["claimed", "enrollment-unavailable"]);
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

const channel = parentPort;
if (channel) {
  const [, , path, id, code, hex] = process.argv;
  assert(path && id && code && hex);
  const db = openApprovalStore(path, false);
  channel.once("message", () => {
    let reply = "claimed";
    try {
      assert.equal(
        db.claimEnrollment(id, registrar, { ...scope, code }, Buffer.from(hex, "hex")),
        true,
      );
    } catch (error) {
      assert(error instanceof Error && error.message === "enrollment-unavailable");
      reply = error.message;
    } finally {
      db.close();
    }
    channel.postMessage(reply, []);
  });
  channel.postMessage("ready", []);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-enrollment-"));
  try {
    exercise(join(dir, "journal.sqlite"));
    upgrade(join(dir, "legacy.sqlite"));
    upgradeClaims(join(dir, "claims.sqlite"));
    await race(join(dir, "approval.sqlite"), "town", scope, next);
    await race(join(dir, "alias.sqlite"), "alias", scope, next);
    await race(join(dir, "challenge.sqlite"), "fresh", fresh, challenge);
    console.log("Enrollment claims stayed single-use across competing workers and restarts.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
