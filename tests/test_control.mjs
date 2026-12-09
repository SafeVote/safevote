// The domain accepts only principals supplied by the server session adapter.
// Run after "make build" for the final handoff to the Lean ceremony checker.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { openControl, enrollmentMessage, validateBundle } from "../remote/control/index.mjs";
import { configure, createOperator } from "../remote/ceremony.mjs";
import { B, W, read, privateKey, publicKey, signature, verify } from "../remote/shared.mjs";

const dir = mkdtempSync(join(tmpdir(), "sv-control-"));
const file = join(dir, "registrar.sqlite");
const owner = { issuer: "https://one.example", subject: "100" };
const other = { issuer: "https://two.example", subject: owner.subject };
const recipient = { ...owner, subject: "101" };
let time = 1700000000;
const clock = () => time;
const manifest = {
  title: "Cedar County election",
  start: time + 864000,
  stop: time + 900000,
  contests: [
    ["Representative", ["Lee", "Taylor"]],
    ["Library", ["Yes", "No"]],
  ],
};
const key = privateKey(),
  voter = publicKey(key);
const backup = privateKey(),
  second = publicKey(backup);
const sign = (challenge, k = key) => signature(k, enrollmentMessage(challenge));
const err = (name, fn) => assert.throws(fn, { code: name });
let db, peer;
try {
  db = openControl(file, { clock });
  peer = openControl(file, { clock });
  assert.equal(statSync(file).mode & 0o077, 0);
  for (const actor of [
    null,
    {},
    { subject: "x" },
    { issuer: "x", subject: "" },
    { issuer: "x", subject: "\0root" },
  ])
    err("unauthenticated", () => db.create(actor, manifest));
  for (const title of ["", " hello", "a".repeat(309), "Démo", "Test\nElection"])
    err("invalid-title", () => db.create(owner, { ...manifest, title }));
  for (const contests of [
    [],
    [["Q", ["A"]]],
    [["Q", ["A", "A"]]],
    [["Q", ["Leave blank", "No"]]],
    [
      ["Q", ["A", "B"]],
      ["Q", ["C", "D"]],
    ],
    Array.from({ length: 5 }, (_, i) => [String(i), Array.from({ length: 31 }, (_, j) => String(j))]),
  ])
    err("invalid-contests", () => db.create(owner, { ...manifest, contests }));
  for (const bad of [
    { start: time },
    { stop: manifest.start },
    { stop: 2 ** 32 },
    { start: time + 0.5 },
  ])
    err("invalid-window", () => db.create(owner, { ...manifest, ...bad }));
  assert.deepEqual(db.list(owner), []);
  const { id, epoch, revision } = db.create(owner, {
    ...manifest,
    owner: other,
    epoch: "00".repeat(32),
  });
  assert.notEqual(epoch, "00".repeat(32));
  assert.deepEqual(db.list(other), []);
  const separate = db.create(other, manifest);
  assert.notEqual(separate.epoch, epoch);
  assert.deepEqual(
    peer.list(owner).map((e) => e.id),
    [id],
  );
  err("empty-roll", () => db.freeze(owner, id, revision));
  err("not-frozen", () => db.exportElection(owner, id));
  err("invalid-label", () => db.invite(owner, id, "  "));
  err("invalid-label", () => db.invite(owner, id, "line\nbreak"));
  const first = db.invite(owner, id, "  Resident   A  ", recipient);
  assert.equal(first.expires, time + 7 * 86400);
  err("duplicate-label", () => db.invite(owner, id, "resident a"));
  err("duplicate-label", () => db.invite(owner, id, "Resident B", recipient));
  for (const principal of [other, recipient]) {
    for (const action of [
      () => peer.get(principal, id),
      () => peer.invite(principal, id, "Unauthorized"),
      () => peer.withdraw(principal, id, first.seatId),
      () => peer.reissue(principal, id, first.seatId),
      () => peer.freeze(principal, id, 2),
      () => peer.exportElection(principal, id),
      () => peer.audit(principal, id),
    ])
      err("not-found", action);
  }
  err("seat-unavailable", () => peer.withdraw(other, separate.id, first.seatId));
  err("pending-invites", () => db.freeze(owner, id, 2));
  err("invalid-invite", () => peer.preview(first.token));
  err("invalid-invite", () => peer.preview(first.token, other));
  assert.deepEqual(db.preview(first.token, recipient), {
    title: manifest.title,
    start: manifest.start,
    stop: manifest.stop,
    expires: first.expires,
  });
  err("invalid-invite", () => peer.challenge(first.token, voter));
  err("invalid-invite", () => peer.challenge(first.token, voter, other));
  const old = db.challenge(first.token, voter, recipient);
  assert.equal(old.start, manifest.start);
  assert.equal(old.stop, manifest.stop);
  const fresh = peer.reissue(owner, id, first.seatId);
  assert.notEqual(first.token, fresh.token);
  err("invalid-invite", () => peer.preview(first.token, recipient));
  err("invalid-invite", () => db.enroll(first.token, voter, sign(old.challenge), recipient));
  err("invalid-invite", () => db.challenge(fresh.token, voter, other));
  err("challenge-expired", () => db.enroll(fresh.token, voter, sign(old.challenge), recipient));
  err("invalid-voter-key", () => db.challenge(fresh.token, "0".repeat(512), recipient));
  const proof = db.challenge(fresh.token, voter, recipient);
  time = proof.expires;
  err("challenge-expired", () => db.enroll(fresh.token, voter, sign(proof.challenge), recipient));
  const redone = peer.challenge(fresh.token, voter, recipient);
  const good = sign(redone.challenge);
  err("invalid-proof", () => db.enroll(fresh.token, voter, sign(proof.challenge), recipient));
  err("invalid-proof", () => db.enroll(fresh.token, voter, sign(redone.challenge, backup), recipient));
  err("invalid-proof", () => db.enroll(fresh.token, second, sign(redone.challenge, backup), recipient));
  err("invalid-proof", () =>
    db.enroll(fresh.token, voter, signature(key, Buffer.from(redone.challenge, "hex")), recipient),
  );
  err("invalid-invite", () => db.enroll(fresh.token, voter, good, owner));
  assert.equal(db.enroll(fresh.token, voter, good, recipient).status, "enrolled");
  err("invalid-invite", () => peer.enroll(fresh.token, voter, good, recipient));
  err("seat-unavailable", () => peer.reissue(owner, id, first.seatId));

  const secondInvite = db.invite(owner, id, "Resident B");
  const unchanged = db.get(owner, id);
  const duplicate = db.challenge(secondInvite.token, voter);
  err("key-already-used", () => db.enroll(secondInvite.token, voter, sign(duplicate.challenge)));
  assert.deepEqual(peer.get(owner, id), unchanged);
  const replacement = peer.challenge(secondInvite.token, second);
  assert.equal(
    peer.enroll(secondInvite.token, second, sign(replacement.challenge, backup)).status,
    "enrolled",
  );
  err("stale-revision", () => db.freeze(owner, id, unchanged.revision));
  const beforeRemoval = db.get(owner, id);
  assert.deepEqual(beforeRemoval.counts, { invited: 0, enrolled: 2, withdrawn: 0 });
  db.withdraw(owner, id, secondInvite.seatId);
  err("stale-revision", () => peer.freeze(owner, id, beforeRemoval.revision));
  const lost = db.invite(owner, id, "Resident B");
  err("pending-invites", () => peer.freeze(owner, id, peer.get(owner, id).revision));
  const unused = db.challenge(lost.token, second);
  db.withdraw(owner, id, lost.seatId);
  err("invalid-invite", () => db.enroll(lost.token, second, sign(unused.challenge, backup)));
  const claimant = peer.invite(other, separate.id, "New voter");
  const used = peer.challenge(claimant.token, second);
  err("key-already-used", () => peer.enroll(claimant.token, second, sign(used.challenge, backup)));
  // The browser credential signs exactly the domain-separated bytes expected by the registrar.
  const link = peer.invite(owner, id, "Resident C");
  const password = "synthetic test secret";
  const credential = await B.unlock(await B.register(password), password);
  assert.deepEqual(db.preview(link.token), {
    title: manifest.title,
    start: manifest.start,
    stop: manifest.stop,
    expires: link.expires,
  });
  const { challenge } = db.challenge(link.token, credential.voter);
  const prefixed = W.cat(B.utf8("SafeVote/control-1/enrollment-proof\0"), W.raw(challenge, 32));
  const sig = W.hex(
    new Uint8Array(
      await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, credential.key, prefixed),
    ),
  );
  db.enroll(link.token, credential.voter, sig);
  err("invalid-invite", () => db.preview(link.token));
  const writer = new DatabaseSync(file);
  try {
    assert.throws(
      () => writer.prepare("UPDATE seats SET voter=? WHERE id=?").run(second, first.seatId),
      /immutable-seat/,
    );
    assert.throws(
      () => writer.prepare("UPDATE seats SET status='enrolled' WHERE id=?").run(lost.seatId),
      /immutable-seat/,
    );
  } finally {
    writer.close();
  }
  const review = peer.get(owner, id);
  const frozen = db.freeze(owner, id, review.revision);
  assert.equal(frozen.state, "frozen");
  assert.deepEqual(frozen.counts, { invited: 0, enrolled: 2, withdrawn: 2 });
  for (const action of [
    () => peer.freeze(owner, id, review.revision),
    () => peer.invite(owner, id, "Resident D"),
    () => peer.withdraw(owner, id, first.seatId),
    () => peer.reissue(owner, id, first.seatId),
  ])
    err("election-frozen", action);
  const bundle = peer.exportElection(owner, id);
  assert.deepEqual(bundle.roll, [voter, credential.voter].sort());
  assert.deepEqual(bundle.spec, { epoch, ...manifest });
  assert.deepEqual(validateBundle(bundle, frozen.digest), bundle);
  for (const invalid of [
    { ...bundle, spec: { ...bundle.spec, recipient } },
    { ...bundle, owner },
    { ...bundle, spec: { ...bundle.spec, title: "Altered" } },
    { ...bundle, roll: [...bundle.roll].reverse() },
    { ...bundle, roll: [voter, voter] },
    { ...bundle, roll: [voter] },
    { ...bundle, roll: [] },
  ])
    assert.throws(() => validateBundle(invalid, frozen.digest));
  err("invalid-frozen-roll", () => validateBundle(bundle));
  err("invalid-frozen-roll", () => validateBundle(bundle, "0".repeat(64)));
  const history = db.audit(owner, id);
  assert.equal(history.length, frozen.revision);
  assert.equal(history.at(-1).commitment, bundle.digest);
  const confidential = [
    owner.issuer,
    first.token,
    fresh.token,
    link.token,
    first.seatId,
    "Resident A",
    sig,
  ];
  for (const secret of confidential) assert(!JSON.stringify(bundle).includes(secret));
  for (const secret of [
    owner.issuer,
    first.token,
    fresh.token,
    link.token,
    second,
    voter,
    credential.voter,
    sig,
  ])
    assert(!JSON.stringify([history, review, frozen]).includes(secret));
  db.close();
  db = openControl(file, { clock });
  assert.deepEqual(db.exportElection(owner, id), bundle);
  assert.deepEqual(db.audit(owner, id), history);
  time = claimant.expires;
  err("invite-expired", () => db.preview(claimant.token));
  err("invite-expired", () => db.challenge(claimant.token, voter));
  const newLink = db.reissue(other, separate.id, claimant.seatId);
  assert.equal(newLink.expires, manifest.start);
  time = manifest.start;
  err("invite-expired", () => db.challenge(newLink.token, voter));
  err("enrollment-closed", () => db.freeze(other, separate.id, db.get(other, separate.id).revision));
  assert.deepEqual(db.exportElection(owner, id), bundle);
  const raw = new DatabaseSync(file);
  try {
    const hits = raw
      .prepare(
        `SELECT count(*) n FROM seats WHERE election=? AND
      (token_hash IS NOT NULL OR voter IS NOT NULL OR recipient IS NOT NULL OR nonce IS NOT NULL)`,
      )
      .get(id);
    assert.equal(hits.n, 0);
    assert.throws(
      () => raw.prepare("UPDATE elections SET frozen_roll='[]' WHERE id=?").run(id),
      /immutable-election/,
    );
    assert.throws(
      () => raw.prepare("UPDATE seats SET status='withdrawn' WHERE election=?").run(id),
      /immutable-seat/,
    );
    assert.throws(
      () => raw.prepare("DELETE FROM history WHERE election=?").run(id),
      /immutable-history/,
    );
    assert.throws(
      () => raw.prepare("UPDATE history SET action='modified' WHERE election=?").run(id),
      /immutable-history/,
    );
  } finally {
    raw.close();
  }
  const foreign = join(dir, "foreign.sqlite");
  const unrelated = new DatabaseSync(foreign);
  unrelated.exec("CREATE TABLE unrelated (id TEXT)");
  unrelated.close();
  err("wrong-control-store", () => openControl(foreign));
  // Hand the exact exported files to the existing ceremony and verify the resulting config in Lean.
  const announcements = [];
  for (const [role, n] of [
    ["guardian", 3],
    ["witness", 4],
    ["intake", 1],
  ]) {
    for (let i = 1; i <= n; i++) {
      const path = join(dir, role + i);
      await createOperator(path, bundle.spec.epoch, role, i);
      announcements.push(read(join(path, "public.json")));
    }
  }
  const published = join(dir, "public");
  const { pin } = await configure(published, bundle.spec, bundle.roll, announcements);
  const trust = read(join(published, "election.json"));
  assert.equal(verify("box-config", trust, []).electionPin, pin);
  assert.deepEqual(read(join(published, "roll.json")), bundle.roll);
  assert.equal((await B.election(...trust)).eligible, 2);
  console.log(
    "Organizer isolation, invite rotation and expiry, enrollment proof, withdrawal, review, freeze and Lean ceremony passed.",
  );
} finally {
  db?.close();
  peer?.close();
  rmSync(dir, { recursive: true, force: true });
}
