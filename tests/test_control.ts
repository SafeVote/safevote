// The Format 1 test registrar accepts only principals supplied by its session adapter.
// Run after "make reference-cli" for the final handoff to the Lean ceremony checker.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, sign as signDigest } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  digest as registrationDigest,
  issuePayload,
  rosterPolicy,
  verifyRoster,
} from "./reference/control/roster.ts";
import type { RosterRecord } from "./reference/control/roster.ts";
import {
  openControl,
  enrollmentMessage,
  readsAsBlank,
  validateBundle,
} from "./reference/control/index.ts";
import type { Control, ControlOptions, Invitation, Principal } from "./reference/control/index.ts";
import { announcementOf, configure, createOperator } from "./reference/box/ceremony.ts";
import { B, W, read, privateKey, publicKey, signature, verify } from "../remote/shared.ts";
import { statement } from "../remote/sqlite.ts";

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
const sign = (challenge: string, k = key): string => signature(k, enrollmentMessage(challenge));
const err = (name: string, fn: () => unknown): void => assert.throws(fn, { code: name });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
// Every store still open when the test ends, on success or failure.
const stores = new Set<Control>();
const open = (filename: string, options?: ControlOptions): Control => {
  const store = openControl(filename, options);
  stores.add(store);
  return store;
};
const close = (store: Control): void => {
  stores.delete(store);
  store.close();
};
try {
  const db = open(file, { clock }),
    peer = open(file, { clock });
  assert.equal(statSync(file).mode & 0o077, 0);
  for (const actor of [
    null,
    {},
    { subject: "x" },
    { issuer: "x", subject: "" },
    { issuer: "x", subject: "\0root" },
  ])
    // Reflect.apply stands in for an adapter that bypasses the Principal type.
    err("unauthenticated", () => {
      Reflect.apply(db.create, db, [actor, manifest]);
    });
  for (const title of ["", " hello", "a".repeat(309), "Démo", "Test\nElection"])
    err("invalid-title", () => db.create(owner, { ...manifest, title }));
  for (const contests of [
    [],
    [["Q", ["A"]]],
    [["Q", ["A", "A"]]],
    [
      ["Q", ["A", "B"]],
      ["Q", ["C", "D"]],
    ],
    Array.from({ length: 5 }, (_contest, i) => [
      String(i),
      Array.from({ length: 31 }, (_option, j) => String(j)),
    ]),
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
  err("invalid-proof", () =>
    db.enroll(fresh.token, voter, sign(redone.challenge, backup), recipient),
  );
  err("invalid-proof", () =>
    db.enroll(fresh.token, second, sign(redone.challenge, backup), recipient),
  );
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
  const frozenDigest = frozen.digest;
  assert(frozenDigest !== null);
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
  assert.deepEqual(bundle.roll, [voter, credential.voter].toSorted());
  assert.deepEqual(bundle.spec, { epoch, ...manifest });
  assert.deepEqual(validateBundle(bundle, frozenDigest), bundle);
  for (const invalid of [
    { ...bundle, spec: { ...bundle.spec, recipient } },
    { ...bundle, owner },
    { ...bundle, spec: { ...bundle.spec, title: "Altered" } },
    { ...bundle, roll: bundle.roll.toReversed() },
    { ...bundle, roll: [voter, voter] },
    { ...bundle, roll: [voter] },
    { ...bundle, roll: [] },
  ])
    assert.throws(() => validateBundle(invalid, frozenDigest));
  err("invalid-frozen-roll", () => validateBundle({ ...bundle, roll: ["00"] }, frozenDigest));
  err("invalid-frozen-roll", () => validateBundle(bundle));
  err("invalid-frozen-roll", () => validateBundle(bundle, "0".repeat(64)));
  const history = db.audit(owner, id);
  assert.equal(history.length, frozen.revision);
  assert.equal(history.at(-1)?.commitment, bundle.digest);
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
  close(db);
  const reopened = open(file, { clock });
  assert.deepEqual(reopened.exportElection(owner, id), bundle);
  assert.deepEqual(reopened.audit(owner, id), history);
  time = claimant.expires;
  err("invite-expired", () => reopened.preview(claimant.token));
  err("invite-expired", () => reopened.challenge(claimant.token, voter));
  const newLink = reopened.reissue(other, separate.id, claimant.seatId);
  assert.equal(newLink.expires, manifest.start);
  time = manifest.start;
  err("invite-expired", () => reopened.challenge(newLink.token, voter));
  err("enrollment-closed", () =>
    reopened.freeze(other, separate.id, reopened.get(other, separate.id).revision),
  );
  assert.deepEqual(reopened.exportElection(owner, id), bundle);
  const raw = new DatabaseSync(file);
  try {
    const hits = statement<{ n: number }>(
      raw,
      `SELECT count(*) n FROM seats WHERE election=? AND
      (token_hash IS NOT NULL OR voter IS NOT NULL OR recipient IS NOT NULL OR nonce IS NOT NULL)`,
    ).get(id);
    assert.equal(hits?.n, 0);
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
  await testBlankChoice();
  testSignedRoll();
  testLimits();
  // Hand the exact exported files to the existing ceremony and verify the resulting config in Lean.
  // Each operator works in a directory of its own, so the eight can prepare together.
  const operators = [
    ["guardian", 3],
    ["witness", 4],
    ["intake", 1],
  ] as const;
  const announcements = await Promise.all(
    operators.flatMap(([role, n]) =>
      Array.from({ length: n }, async (_, i) => {
        const operatorDir = join(dir, role + (i + 1));
        await createOperator(operatorDir, bundle.spec.epoch, role, i + 1);
        return announcementOf(read(join(operatorDir, "public.json")));
      }),
    ),
  );
  const published = join(dir, "public");
  const { pin } = await configure(published, bundle.spec, bundle.roll, announcements);
  const trust = read(join(published, "election.json"));
  assert.equal(verify("box-config", trust, []).electionPin, pin);
  assert.deepEqual(read(join(published, "roll.json")), bundle.roll);
  assert(Array.isArray(trust));
  const parts: unknown[] = trust;
  const [trustedPin, config] = parts;
  assert(typeof trustedPin === "string");
  assert.equal((await B.election(trustedPin, config)).eligible, 2);
  console.log(
    "Organizer isolation, invite rotation and expiry, enrollment proof, withdrawal, review, freeze and Lean ceremony passed.",
  );
} finally {
  for (const store of stores) store.close();
  rmSync(dir, { recursive: true, force: true });
}

// Two offline workstations, one online registrar and a separate reviewing
// operator. File-only transfer avoids deploying issuer or reviewer HTTP routes.
function path(name: string): string {
  return join(dir, name);
}
function save(name: string, value: unknown): void {
  writeFileSync(path(name), JSON.stringify(value));
}
function offline(...args: string[]): string {
  return execFileSync(
    process.execPath,
    [join(import.meta.dirname, "reference/control/roster-cli.ts"), ...args],
    { cwd: dir, stdio: "pipe", encoding: "utf8" },
  );
}
function accountCode(): string {
  return randomBytes(32).toString("base64url");
}
// Ten minutes before opening, while enrollment is still possible.
function beforeOpening(): number {
  return manifest.start - 600;
}
function testSignedRoll(): void {
  offline("keygen", "issuer");
  offline("keygen", "reviewer");
  assert.equal(statSync(path("issuer.pem")).mode & 0o077, 0);
  assert.throws(() => offline("keygen", "issuer"), /output-already-exists/);
  assert.throws(
    () => offline("policy", "D1", "B2", "issuer.pub", "issuer.pub", "bad"),
    /invalid-roster-policy/,
  );
  offline("policy", "D1", "B2", "issuer.pub", "reviewer.pub", "policy");
  const policy = rosterPolicy(read(path("policy")));
  const origin = owner.issuer,
    options = { clock: beforeOpening, origin, policy };
  const filename = path("guarded.sqlite");
  const service = openControl(filename, options);
  try {
    err("roster-policy-mismatch", () => openControl(filename));
    err("roster-policy-mismatch", () =>
      openControl(filename, { ...options, origin: other.issuer }),
    );
    err("roster-policy-mismatch", () =>
      openControl(filename, { ...options, policy: { ...policy, style: "B3" } }),
    );
    err("practice-store-mismatch", () => openControl(file, options));
    const { id } = service.create(owner, manifest);
    const scope = service.request(owner, id);
    const id1 = "01".repeat(16),
      id2 = "02".repeat(16);
    const a = { issuer: origin + "/registration", subject: accountCode() };
    const b = { issuer: a.issuer, subject: accountCode() };
    const alice = { id: id1, accountCode: a.subject, district: "D1", style: "B2" };
    const bob = { ...alice, id: id2, accountCode: b.subject };
    const issue = (changes: Record<string, string>) =>
      issuePayload(policy, scope, [alice, { ...bob, ...changes }]);
    for (const bad of [
      { id: id1 },
      { id: "name" },
      { accountCode: a.subject },
      { email: "forbidden" },
    ])
      err("invalid-roster", () => issue(bad));
    for (const bad of [{ district: "D2" }, { style: "B3" }])
      err("wrong-ballot-style", () => issue(bad));
    err("invalid-reference", () => issue({ accountCode: "ambiguous" }));
    err("not-found", () => service.request(other, id));
    err("roster-required", () => service.invite(owner, id, id1, a));
    save("request", scope);
    save("people", [bob, alice]);
    assert.throws(
      () => offline("issue", "policy", "request", "people", "reviewer.pem", "bad"),
      /wrong-signing-key/,
    );
    offline("issue", "policy", "request", "people", "issuer.pem", "signed");
    const signed = read(path("signed"));
    assert(isRecord(signed) && typeof signed["signature"] === "string");
    const issuerSignature = signed["signature"];
    assert(!JSON.stringify(signed).includes(a.subject));
    assert(!JSON.stringify(signed).includes(b.subject));
    const another = service.create(owner, manifest);
    err("wrong-roster-scope", () => service.importRoster(owner, another.id, signed));
    err("not-found", () => service.importRoster(other, id, signed));
    // Keep the issuer's signature and change what it is supposed to cover.
    const { roster } = verifyRoster(policy, scope, signed);
    const [one, two] = roster.records;
    assert(one && two);
    const altered = (records: RosterRecord[]) => ({
      roster: { ...roster, records },
      signature: issuerSignature,
    });
    const swapped = { ...one, account: "ff".repeat(32) };
    err("invalid-roster-signature", () => service.importRoster(owner, id, altered([swapped, two])));
    err("wrong-ballot-style", () =>
      service.importRoster(owner, id, altered([{ ...swapped, style: "other" }, two])),
    );
    const invalid = altered([two, two]);
    err("invalid-roster", () => service.importRoster(owner, id, invalid));
    assert.deepEqual(service.importRoster(owner, id, signed).roster?.missing, [id1, id2]);
    err("roster-already-set", () => service.importRoster(owner, id, signed));
    err("ineligible-voter", () => service.invite(owner, id, "ff".repeat(16)));
    err("ineligible-voter", () => service.invite(owner, id, id1, b));
    const first = service.invite(owner, id, id1);
    assert(first.bound);
    err("duplicate-label", () => service.invite(owner, id, id1));
    for (const account of [undefined, b, { ...a, issuer: "https://attacker.invalid" }])
      err("invalid-invite", () => service.preview(first.token, account));
    const enroll = (invite: Invitation, who: Principal, sk: string) => {
      const pk = publicKey(sk);
      const proof = service.challenge(invite.token, pk, who);
      return service.enroll(invite.token, pk, sign(proof.challenge, sk), who);
    };
    enroll(first, a, key);
    const revision = () => service.get(owner, id).revision;
    err("incomplete-roster", () => service.review(owner, id, revision()));
    const pending = service.invite(owner, id, id2, b);
    err("pending-invites", () => service.review(owner, id, revision()));
    enroll(pending, b, backup);
    err("not-found", () => service.review(other, id, revision()));
    const prepare = (): string => {
      const packet = service.review(owner, id, revision());
      save("packet", packet);
      const inspected: unknown = JSON.parse(offline("inspect", "policy", "signed", "packet"));
      assert(isRecord(inspected));
      assert.deepEqual(inspected["voterIds"], [id1, id2]);
      assert.equal(inspected["enrolled"], 2);
      assert.equal(inspected["packageDigest"], packet.bundle.digest);
      const reviewDigest = inspected["reviewDigest"];
      assert(typeof reviewDigest === "string");
      return reviewDigest;
    };
    const prior = revision();
    const digest = prepare();
    err("approval-required", () => service.freeze(owner, id, prior));
    assert.throws(
      () => offline("approve", "policy", "signed", "packet", digest, "issuer.pem", "bad"),
      /wrong-signing-key/,
    );
    offline("approve", "policy", "signed", "packet", digest, "reviewer.pem", "old");
    const old = read(path("old"));
    assert(isRecord(old));
    const forged = signDigest(
      null,
      Buffer.from(digest, "hex"),
      readFileSync(path("issuer.pem")),
    ).toString("base64url");
    err("invalid-approval", () => service.freeze(owner, id, prior, { ...old, signature: forged }));
    service.withdraw(owner, id, pending.seatId);
    err("stale-revision", () => service.freeze(owner, id, prior, old));
    err("incomplete-roster", () => service.freeze(owner, id, revision(), old));
    enroll(service.invite(owner, id, id2), b, privateKey());
    err("approval-required", () => service.freeze(owner, id, revision(), old));
    const reviewed = prepare();
    assert.notEqual(digest, reviewed);
    assert.throws(
      () => offline("approve", "policy", "signed", "packet", digest, "reviewer.pem", "bad"),
      /review-changed/,
    );
    const packet = read(path("packet"));
    assert(isRecord(packet));
    save("tampered", { ...packet, rosterDigest: registrationDigest("roster", invalid.roster) });
    assert.throws(() => offline("inspect", "policy", "signed", "tampered"), /invalid-review/);
    offline("approve", "policy", "signed", "packet", reviewed, "reviewer.pem", "approval");
    const approval = read(path("approval"));
    assert(isRecord(approval) && typeof approval["signature"] === "string");
    const closed = service.freeze(owner, id, revision(), approval);
    const events = service.audit(owner, id);
    assert.equal(events.at(-2)?.commitment, reviewed);
    assert.equal(events.at(-2)?.action, "approved");
    assert.equal(events.at(-1)?.commitment, closed.digest);
    const bundle = service.exportElection(owner, id);
    assert.deepEqual(bundle, packet["bundle"]);
    save("released", bundle);
    assert.equal(
      offline("verify", "policy", "signed", "packet", "approval", "released").trim(),
      bundle.digest,
    );
    assert.throws(
      () => offline("verify", "policy", "signed", "packet", "approval", "request"),
      /package-mismatch/,
    );
    for (const secret of [
      a.subject,
      b.subject,
      id1,
      id2,
      issuerSignature,
      approval["signature"],
      policy.issuerKey,
    ])
      assert(!JSON.stringify([bundle, events]).includes(secret));
    const check = new DatabaseSync(filename, { readOnly: true });
    try {
      const stored = statement<{ signed: string | null }>(
        check,
        "SELECT signed FROM rosters WHERE election=?",
      ).get(id);
      assert.equal(stored?.signed, null);
      assert.notEqual(stored, undefined);
      const mapped = statement<{ n: number }>(
        check,
        "SELECT count(*) AS n FROM seats WHERE recipient IS NOT NULL OR voter IS NOT NULL",
      ).get();
      assert.equal(mapped?.n, 0);
    } finally {
      check.close();
    }
    const reopened = openControl(filename, options);
    try {
      assert.deepEqual(reopened.exportElection(owner, id), bundle);
    } finally {
      reopened.close();
    }
  } finally {
    service.close();
  }
  console.log(
    "Signed cohort, scoped account matching, independent review and operator verification passed.",
  );
}

// The protocol adds a last choice to every contest that leaves it blank, and
// each page names it from its catalogue. A choice of the organizer's that spells
// one of those names would show a voter two choices that mean the same thing.
async function testBlankChoice(): Promise<void> {
  const store = openControl(":memory:", { clock: beforeOpening });
  try {
    const offer = (choice: string) => () =>
      store.create(owner, { ...manifest, contests: [["Q", ["Yes", choice]]] });
    for (const choice of [
      "Leave blank",
      "leave blank",
      "LEAVE BLANK",
      "Leave  blank",
      "Leave-blank",
      "leave_blank",
      "Leave blank.",
      "(Leave blank)",
      "Leaveblank",
    ])
      err("blank-choice", offer(choice));
    // White space around a choice and letters outside plain English are refused as before.
    for (const choice of [
      " Leave blank",
      "Leave blank ",
      "Leave\tblank",
      "Leave blank",
      "Léave blank",
      "Ｌｅａｖｅ ｂｌａｎｋ",
    ])
      err("invalid-contests", offer(choice));
    // Other words stay the organizer's to use, whatever they mean.
    for (const choice of ["Blank", "Leave", "Leave it blank", "Abstain", "None of the above"])
      assert.equal(offer(choice)().contests[0]?.[1][1], choice);
    assert.equal(store.list(owner).length, 5);
    // The same rule guards a package on its way to the operators.
    err("blank-choice", () =>
      validateBundle({
        spec: { ...manifest, epoch: "00".repeat(32), contests: [["Q", ["Yes", "leave blank"]]] },
        roll: [voter],
        digest: "00".repeat(32),
      }),
    );
  } finally {
    store.close();
  }
  // The name of the blank choice in every catalogue of every locale is one the registrar refuses.
  const locales = new URL("../ui/i18n/locales/", import.meta.url);
  let rehearsalChecked = false;
  for (const locale of readdirSync(locales))
    for (const surface of readdirSync(new URL(locale + "/", locales))) {
      const module: unknown = await import(new URL(locale + "/" + surface, locales).href);
      for (const catalogue of isRecord(module) ? Object.values(module) : []) {
        const name = isRecord(catalogue) ? catalogue["ballot.blank"] : undefined;
        if (typeof name !== "string") continue;
        assert.match(name, /[\p{L}\p{N}]/u, "a name for the blank choice needs a letter");
        assert(readsAsBlank(name), "the registrar does not reserve “" + name + "”");
        if (locale === "en" && surface === "dev.ts") rehearsalChecked = true;
      }
    }
  assert(rehearsalChecked, "the English rehearsal catalogue names the blank choice");
  console.log("Choices that read as the blank choice were refused, in every catalogue’s words.");
}

// Elections, seats and history are permanent, so each account's growth is capped.
function testLimits(): void {
  for (const limits of [{ elections: 0 }, { invitations: 1.5 }, { elections: -1 }])
    err("invalid-limits", () => openControl(":memory:", { limits }));
  const capped = openControl(":memory:", {
    clock: beforeOpening,
    limits: { elections: 2, invitations: 3 },
  });
  try {
    const { id } = capped.create(owner, manifest);
    capped.create(owner, manifest);
    err("election-limit-reached", () => capped.create(owner, manifest));
    assert.equal(capped.list(owner).length, 2);
    // The cap belongs to one account. Invalid input still reports its own error.
    const elsewhere = capped.create(other, manifest);
    err("invalid-title", () => capped.create(owner, { ...manifest, title: "" }));
    const first = capped.invite(owner, id, "Resident A");
    const fresh = capped.reissue(owner, id, first.seatId);
    const last = capped.invite(owner, id, "Resident B");
    const before = capped.get(owner, id);
    err("invitation-limit-reached", () => capped.invite(owner, id, "Resident C"));
    err("invitation-limit-reached", () => capped.reissue(owner, id, last.seatId));
    assert.deepEqual(capped.get(owner, id), before);
    // Withdrawing frees no budget: the withdrawn seat and its history remain.
    capped.withdraw(owner, id, last.seatId);
    err("invitation-limit-reached", () => capped.invite(owner, id, "Resident B"));
    // Outstanding links still work, and other elections have their own budget.
    const proof = capped.challenge(fresh.token, voter);
    assert.equal(capped.enroll(fresh.token, voter, sign(proof.challenge)).status, "enrolled");
    assert.equal(capped.invite(other, elsewhere.id, "Resident A").bound, false);
    assert.equal(capped.audit(owner, id).length, 6);
  } finally {
    capped.close();
  }
  console.log("Per-account election cap and per-election invitation cap passed.");
}
