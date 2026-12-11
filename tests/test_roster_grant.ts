// A registrar's signature is additional to local approval. Before any device
// sees a challenge, the journal must consume the exact live grant once.
import assert from "node:assert/strict";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { parentPort, Worker } from "node:worker_threads";
import { requestRosterApproval, type RosterPolicy } from "../remote/format2/roster-approval.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";

const issued = 1_800_000_007;
let now = issued * 1000;
mock.method(Date, "now", () => now);
const account = Buffer.alloc(32, 9).toString("base64url");
const digest = (label: string) => hash("sha256", label);
const challenge = (id: string) => hash("sha256", id, "buffer");
const unavailable = /enrollment-unavailable|roster\.unavailable/;

function issuerKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  return { issuer: Buffer.from(x, "base64url").toString("hex"), privateKey };
}
function policy(issuer: string, id: string, revision = 7): RosterPolicy {
  return { issuer, reference: digest("election"), roster: digest("roster-" + id), revision };
}
function scope(id: string) {
  return {
    definition: digest("definition"),
    roll: digest("roll-" + id),
    code: digest("code-" + id),
  };
}
function approve(path: string, id: string, expected: RosterPolicy) {
  const db = openApprovalStore(path, true, expected);
  try {
    db.stage(id, account, scope(id));
    db.approve(id, account, scope(id));
  } finally {
    db.close();
  }
}

async function exercise(path: string) {
  const key = issuerKey();
  const other = issuerKey();
  const id = "town";
  const expected = policy(key.issuer, id);
  const pins = scope(id);
  const supplied = { ...expected };
  const proposed = { ...pins };
  // Two successive approvals have overlapping windows. The first expires
  // while waiting on SQLite, leaving the second usable for a fresh attempt.
  now -= 1000;
  const prior = await requestRosterApproval(expected, pins);
  const oldSignature = sign(null, prior.statement, key.privateKey);
  const oldGrant = await prior.verify(oldSignature);
  now = issued * 1000;
  const db = openApprovalStore(path, true, supplied);
  const pending = requestRosterApproval(supplied, proposed);
  supplied.revision++;
  proposed.roll = digest("substituted");
  const request = await pending;
  const statement = Buffer.from(request.statement);
  const signature = sign(null, statement, key.privateKey);
  request.statement.fill(0);
  await assert.rejects(
    request.verify(sign(null, statement, other.privateKey)),
    /roster\.signature/,
  );
  await assert.rejects(request.verify(signature.subarray(1)), /roster\.signature/);
  const input = Buffer.from(signature);
  const verifying = request.verify(input);
  input.fill(0);
  const grant = await verifying;
  assert.equal(grant.expires, issued + 900);
  assert(Object.isFrozen(grant));
  const bytes = challenge(id);
  try {
    db.stage(id, account, pins);
    const claim = () => db.claimEnrollment(id, account, pins, bytes, grant);
    assert.throws(claim, unavailable);
    db.approve(id, account, pins);
    assert.throws(() => db.claimEnrollment(id, account, pins, bytes), unavailable);
    assert.throws(() => db.claimEnrollment(id, account, pins, bytes, { ...grant }), unavailable);
    for (const field of ["roll", "definition", "code"]) {
      const wrong = await requestRosterApproval(expected, { ...pins, [field]: digest("other") });
      const invalid = await wrong.verify(sign(null, wrong.statement, key.privateKey));
      assert.throws(() => db.claimEnrollment(id, account, pins, bytes, invalid), unavailable);
    }
    now = issued * 1000 - 1;
    assert.throws(claim, unavailable);
  } finally {
    now = issued * 1000;
    db.close();
  }

  // A dashboard can still read local approval. Omitting or substituting the
  // pinned registrar policy must never turn that approval into permission.
  const reopened = openApprovalStore(path, false, expected);
  try {
    for (const changed of [
      undefined,
      { ...expected, issuer: other.issuer },
      { ...expected, reference: digest("another election") },
      { ...expected, roster: digest("another roster") },
      { ...expected, revision: expected.revision - 1 },
    ]) {
      const wrong = openApprovalStore(path, false, changed);
      try {
        assert.equal(wrong.approved(id, account, pins), true);
        for (const alias of [id, "alias"])
          assert.throws(() => wrong.stage(alias, account, pins), /approval-mismatch/);
        if (changed) {
          const r = await requestRosterApproval(changed, pins);
          const signer = changed.issuer === key.issuer ? key : other;
          const replaced = await r.verify(sign(null, r.statement, signer.privateKey));
          assert.throws(
            () => wrong.claimEnrollment(id, account, pins, bytes, replaced),
            /enrollment-unavailable/,
          );
          assert.throws(
            () => reopened.claimEnrollment(id, account, pins, bytes, replaced),
            /roster\.unavailable/,
          );
        } else {
          assert.throws(
            () => wrong.claimEnrollment(id, account, pins, bytes),
            /enrollment-unavailable/,
          );
        }
      } finally {
        wrong.close();
      }
    }

    // A caller can enter the claim just before expiry and wait for SQLite.
    // The one-shot hook restores exec before taking the actual write lock.
    now = oldGrant.expires * 1000 - 1;
    mock.method(
      DatabaseSync.prototype,
      "exec",
      function (this: DatabaseSync, sql: string) {
        assert.equal(sql, "BEGIN IMMEDIATE");
        this.exec(sql);
        now++;
      },
      { times: 1 },
    );
    const stale = () => reopened.claimEnrollment(id, account, pins, bytes, oldGrant);
    assert.throws(stale, /roster\.unavailable/);
    assert.equal(now, oldGrant.expires * 1000);
    await assert.rejects(prior.verify(oldSignature), /roster\.time/);
    assert.throws(stale, /roster\.unavailable/);
    now = grant.expires * 1000 - 1;
    const claim = () => reopened.claimEnrollment(id, account, pins, bytes, grant);
    assert.equal(claim(), true);
    assert.throws(claim, /enrollment-unavailable/);
  } finally {
    reopened.close();
  }
  const saved = new DatabaseSync(path, { readOnly: true });
  try {
    assert(
      saved
        .prepare(`SELECT 1 FROM approvals WHERE id=? AND enrollment_open=0
      AND challenge=? AND roster_statement=? AND roster_signature=?`)
        .get(id, bytes, statement, signature),
    );
  } finally {
    saved.close();
  }

  // Different rolls, election codes, challenges and IDs must not reset the
  // revision floor. Changing either component of the issuer/reference scope can.
  for (const [name, signer, revision, reference, succeeds] of [
    ["older", key, 6, expected.reference, false],
    ["same", key, 7, expected.reference, false],
    ["new", key, 8, expected.reference, true],
    ["issuer", other, 1, expected.reference, true],
    ["reference", key, 1, digest("other"), true],
  ] as const) {
    const p = { ...policy(signer.issuer, name, revision), reference };
    approve(path, name, p);
    const r = await requestRosterApproval(p, scope(name));
    const g = await r.verify(sign(null, r.statement, signer.privateKey));
    const store = openApprovalStore(path, false, p);
    try {
      const claim = (nonce: Buffer) => store.claimEnrollment(name, account, scope(name), nonce, g);
      if (succeeds) {
        assert.throws(() => claim(bytes), unavailable);
        assert.equal(claim(challenge(name)), true);
      } else assert.throws(() => claim(challenge(name)), unavailable);
    } finally {
      store.close();
    }
  }
}

// Both workers verify their own grants and open separate connections before
// the race. Different rolls and challenge bytes compete on the same revision.
async function race(path: string) {
  now = issued * 1000;
  const key = issuerKey();
  const jobs = await Promise.all(
    ["north", "south"].map(async (id) => {
      const p = policy(key.issuer, id);
      approve(path, id, p);
      const request = await requestRosterApproval(p, scope(id));
      return [path, id, key.issuer, sign(null, request.statement, key.privateKey).toString("hex")];
    }),
  );
  const workers = jobs.map((argv) => new Worker(new URL(import.meta.url), { argv }));
  try {
    let ready = 0;
    const results = await Promise.all(
      workers.map(
        (worker) =>
          new Promise<string>((resolve, reject) => {
            worker.once("error", reject);
            worker.once("exit", () => reject(Error("worker exited before claiming")));
            worker.on("message", (reply: unknown) => {
              if (reply === "ready") {
                if (++ready === workers.length)
                  for (const peer of workers) peer.postMessage("claim", []);
              } else if (typeof reply === "string") resolve(reply);
              else reject(Error("bad claim result"));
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
  const [, , path, id, issuer, signature] = process.argv;
  assert(path && id && issuer && signature);
  const expected = policy(issuer, id);
  const request = await requestRosterApproval(expected, scope(id));
  const grant = await request.verify(Buffer.from(signature, "hex"));
  const db = openApprovalStore(path, false, expected);
  channel.once("message", () => {
    let result = "claimed";
    try {
      assert.equal(db.claimEnrollment(id, account, scope(id), challenge(id), grant), true);
    } catch (error) {
      assert(error instanceof Error && error.message === "enrollment-unavailable");
      result = error.message;
    } finally {
      db.close();
    }
    channel.postMessage(result, []);
  });
  channel.postMessage("ready", []);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-roster-grant-"));
  try {
    await exercise(join(dir, "journal.sqlite"));
    await race(join(dir, "race.sqlite"));
  } finally {
    mock.reset();
    rmSync(dir, { recursive: true, force: true });
  }
}
