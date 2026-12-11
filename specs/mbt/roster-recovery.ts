// Each run supplies its own actions because Quint's ITF omits the arguments
// of refusals. Compare both journals and the caller's volatile permission
// after every action. The only cryptography here is fixture generation.
import assert from "node:assert/strict";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { requestRosterApproval } from "../../remote/format2/roster-approval.ts";
import {
  createRosterRecovery,
  initialRosterSnapshot,
  openRosterRecovery,
  type RosterAuthority,
  type RosterSnapshot,
} from "../../remote/organizer/roster-recovery.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const issued = 1_800_000_007;
let now = issued;
const integer = (n: number) => ({ "#bigint": String(n) });
const digest = (s: string) => hash("sha256", s);
function key() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  return { issuer: Buffer.from(x, "base64url").toString("hex"), privateKey };
}
const original = key();
const successor = key();
const scopeFor = (code: number) => ({
  definition: digest("definition"),
  roll: digest("roll-" + code),
  code: digest("code-" + code),
});
const roster = (revision: number) => digest("roster-" + revision);

async function offer(
  id: string,
  code: number,
  issuer: number,
  revision: number,
  nonce: number,
  signed = code,
) {
  const signer = issuer === 1 ? original : successor;
  const policy = {
    issuer: signer.issuer,
    reference: digest("reference"),
    revision,
    roster: roster(revision),
  };
  const stage = { id, policy, scope: scopeFor(code) };
  const request = await requestRosterApproval(policy, scopeFor(signed));
  const signature = sign(null, request.statement, signer.privateKey);
  const grant = await request.verify(signature);
  const challenge = hash("sha256", "challenge-" + nonce, "buffer");
  const evidence = {
    ...stage,
    challenge: challenge.toString("hex"),
    issued,
    claimed: issued,
    signature: signature.toString("hex"),
    statement: request.statement.toString("hex"),
  };
  const model = {
    id,
    code: integer(code),
    signed: integer(signed),
    challenge: integer(nonce),
    policy: {
      issuer: integer(issuer),
      election: integer(1),
      roster: integer(revision),
      revision: integer(revision),
    },
  };
  return { stage, grant, challenge, evidence, model };
}
async function fixtures() {
  return {
    a: await offer("a", 1, 1, 1, 1),
    newer: await offer("b", 2, 1, 2, 2),
    revised: await offer("c", 3, 2, 2, 3),
    successor: await offer("d", 4, 2, 1, 2),
    reused: await offer("c", 3, 2, 2, 1),
    wrong: await offer("c", 3, 2, 2, 3, 1),
  };
}
type Fixtures = Awaited<ReturnType<typeof fixtures>>;
type Action =
  | keyof Fixtures
  | "copy"
  | "wrongCopy"
  | "dispatch"
  | "withdraw"
  | "appoint"
  | "update"
  | "restart"
  | "restore"
  | "expire"
  | "both";
const copied: Action[] = ["a", "copy"];
const rotated: Action[] = [...copied, "dispatch", "withdraw", "appoint", "copy"];
const advanced: Action[] = [...rotated, "update", "copy"];
const runs: [string, ...Action[]][] = [
  ["rotationTest", ...advanced, "revised", "copy", "dispatch"],
  ["sameRevisionTest", ...rotated, "successor"],
  ["sameChallengeTest", ...advanced, "reused"],
  ["revokedTest", "a", "withdraw", "copy", "dispatch"],
  [
    "recoveredTest",
    "a",
    "restart",
    "withdraw",
    "appoint",
    "update",
    "revised",
    "copy",
    "revised",
    "copy",
    "dispatch",
  ],
  ["staleKeyTest", ...advanced, "newer"],
  ["retiredTest", ...rotated, "withdraw", "appoint", "update", "copy", "revised"],
  ["rosterChangedTest", ...copied, "update", "copy", "dispatch"],
  ["expiryTest", "expire", "a"],
  ["committedTest", ...copied, "expire", "dispatch"],
  ["wrongScopeTest", ...advanced, "wrong"],
  ["missingCopyTest", "a", "dispatch", "restart", "a", "copy", "dispatch"],
  ["wrongCopyTest", "a", "wrongCopy"],
  ["localRollbackTest", ...copied, "restore", "a", "copy", "a"],
  ["restoreRevokedTest", "withdraw", "copy", "restore", "a", "copy", "a"],
  ["cachedTest", ...copied, "withdraw", "copy", "dispatch"],
  ["resetTest", ...rotated, "successor"],
  ["pairedTest", ...copied, "restore", "both", "a"],
  ["pairedKeyTest", "withdraw", "copy", "restore", "both", "a"],
];

function replay(dir: string, name: string, actions: Action[], f: Fixtures) {
  const states = trace(dir, "roster-recovery", "rosterRecovery", name, "r");
  assert.equal(states.length, actions.length + 1);
  const open = () =>
    createRosterRecovery(f.a.stage.policy, [
      f.a.stage,
      f.newer.stage,
      f.revised.stage,
      f.successor.stage,
    ]);
  let guard = open();
  let vacancy = guard.latest();
  let token: ReturnType<typeof guard.claim> | undefined;
  const audit: (typeof f.a.model)[] = [];
  let highestTerm = 0;
  let highestRevision = 1;
  now = issued;

  function snapshot(state: RosterSnapshot) {
    const { term, revision, log } = state;
    assert.equal(state.serial, term + revision - 1 + log.length);
    assert.equal(state.issuer, term === 0 ? original.issuer : term === 2 ? successor.issuer : null);
    assert.equal(state.successor, term < 2 ? null : successor.issuer);
    assert.equal(state.original, original.issuer);
    assert.equal(state.reference, f.a.stage.policy.reference);
    assert.equal(state.roster, roster(revision));
    return {
      term: integer(term),
      revision: integer(revision),
      log: log.map((c) => {
        const x = [f.a, f.revised].find((o) => o.stage.id === c.id);
        assert(x);
        assert.deepEqual(c, x.evidence);
        return x.model;
      }),
    };
  }

  function perform(action: Action): string {
    const latest = guard.latest();
    switch (action) {
      case "copy":
        guard.copy(structuredClone(latest));
        return "copy";
      case "wrongCopy":
        guard.copy({
          ...latest,
          log: [{ ...f.a.evidence, challenge: f.newer.evidence.challenge }],
        });
        return "copy";
      case "dispatch":
        assert(token);
        assert.equal(guard.dispatch(token), latest.log.at(-1));
        return "dispatch";
      case "withdraw":
        guard.change(latest, null);
        if (latest.term === 0) vacancy = guard.latest();
        return "change";
      case "appoint":
        guard.change(vacancy, successor.issuer);
        return "change";
      case "update":
        guard.update(latest, 2, roster(2));
        return "update";
      case "expire":
        now = f.a.grant.expires;
        return "expire";
      case "restart":
        guard.restart();
        return "restart";
      case "restore":
        guard.restoreLocal();
        return "restore";
      case "both":
        // Destruction of the independent authority is a weakened assumption,
        // never a recovery operation. Keeping it prevents the same request.
        guard.copy(latest);
        assert.throws(() => guard.claim("a", f.a.grant, f.a.challenge), /roster\.unavailable/);
        guard = open();
        return "both";
      case "a":
      case "newer":
      case "reused":
      case "revised":
      case "successor":
      case "wrong": {
        const x = f[action];
        token = guard.claim(x.stage.id, x.grant, x.challenge);
        audit.push(x.model);
        return "claim";
      }
      default:
        throw Error("unknown action");
    }
  }

  function compare(i: number, event: string) {
    const latest = snapshot(guard.latest());
    const disk = snapshot(guard.local());
    const pending = guard.hasPending();
    highestTerm = Math.max(highestTerm, guard.latest().term);
    highestRevision = Math.max(highestRevision, guard.latest().revision);
    const observed = {
      latest,
      disk,
      pending,
      event,
      expired: now >= f.a.grant.expires,
      audit,
      highestTerm: integer(highestTerm),
      highestRevision: integer(highestRevision),
    };
    // Only the model accepts these final decisions. Verify the precise
    // divergence, including that the strict guard spent nothing else.
    if (i === actions.length && name === "cachedTest") {
      assert.equal(event, "refused");
      assert(pending);
      observed.event = "dispatch";
      observed.pending = false;
    }
    if (i === actions.length && name === "resetTest") {
      assert.equal(event, "refused");
      assert(!pending);
      observed.event = "claim";
      observed.pending = true;
      observed.latest.log.push(f.successor.model);
      observed.audit = [...audit, f.successor.model];
    }
    assert.deepEqual(observed, item(states, i), name + " state " + i);
  }

  compare(0, "start");
  for (const [i, action] of actions.entries()) {
    let event: string;
    try {
      event = perform(action);
    } catch (error) {
      assert(error instanceof Error && error.message === "roster.unavailable");
      event = "refused";
    }
    compare(i + 1, event);
  }
  return states.length;
}

// Concrete distinctions hidden by the model's offer labels.
function checkBoundaries({ a, successor: second, newer }: Fixtures) {
  const stage = a.stage;
  const policy = stage.policy;
  const denied = /roster\.unavailable/;
  // A different proposal ID cannot reuse an unspent code under another key.
  assert.throws(
    () => createRosterRecovery(policy, [stage, { ...second.stage, scope: stage.scope }]),
    denied,
  );
  const scope = { ...stage.scope };
  const guard = createRosterRecovery(policy, [{ ...stage, scope }]);
  scope.roll = digest("another roll");
  const prior = guard.latest();
  const nonce = Buffer.from(a.challenge);
  const permission = guard.claim(stage.id, a.grant, nonce);
  nonce.fill(0);
  const saved = guard.latest();
  assert.deepEqual(saved.log, [a.evidence]);
  for (const value of [
    saved,
    saved.log,
    ...saved.log,
    item(saved.log, 0).scope,
    item(saved.log, 0).policy,
  ])
    assert(Object.isFrozen(value));
  assert.throws(() => guard.change(prior, null), denied);
  assert.throws(() => guard.update(prior, 2, roster(2)), denied);
  assert.throws(() => guard.copy(prior), denied);
  for (const altered of [
    { ...a.evidence, statement: newer.evidence.statement },
    { ...a.evidence, signature: newer.evidence.signature },
    { ...a.evidence, scope },
  ])
    assert.throws(() => guard.copy({ ...saved, log: [altered] }), denied);
  assert.equal(guard.local(), prior);
  guard.copy(saved);
  assert.throws(() => guard.dispatch({ ...permission }), denied);
  assert.deepEqual(guard.dispatch(permission), a.evidence);
  assert.throws(() => guard.dispatch(permission), denied);
  guard.change(saved, null);
  assert.throws(() => guard.change(guard.latest(), original.issuer), denied);

  // A matching key and revision do not excuse a different approved digest.
  const mismatch = createRosterRecovery({ ...policy, roster: digest("another list") }, [stage]);
  assert.throws(() => mismatch.claim(stage.id, a.grant, a.challenge), denied);
}

// The custodian outlives all handles. Clone both directions so no caller
// gets to use object identity as a substitute for checking the actual bytes.
function checkReopen({ a, revised, reused }: Fixtures) {
  const policy = a.stage.policy;
  const reviews = [a.stage, revised.stage];
  const denied = /roster\.unavailable/;
  const initial = initialRosterSnapshot(policy, reviews);
  let head = initial;
  let loseReply = true;
  const authority: RosterAuthority = {
    atomic(work) {
      let next = head;
      const result = work(structuredClone(head), (value) => {
        next = structuredClone(value);
      });
      if (next !== head) {
        head = next;
        if (loseReply) throw Error("lost-reply");
      }
      return result;
    },
  };
  const open = (prior?: RosterSnapshot) => openRosterRecovery(policy, reviews, authority, prior);
  const first = open();
  const competing = open();
  assert.throws(() => first.claim("a", a.grant, a.challenge), /lost-reply/);
  assert(!first.hasPending());
  loseReply = false;
  const spent = first.latest();
  assert.deepEqual(spent.log, [a.evidence]);
  assert.throws(() => competing.claim("a", a.grant, a.challenge), denied);
  assert.throws(() => competing.change(initial, null), denied);
  const restored = open();
  assert(!restored.hasPending());
  restored.copy(spent);
  assert.throws(() => restored.dispatch({ serial: spent.serial }), denied);
  assert.throws(() => restored.claim("a", a.grant, a.challenge), denied);

  // A fresh handle can withdraw with a lagging local copy. No prior or
  // later handle can accept a replacement history at any observed position.
  competing.change(spent, null);
  const vacant = competing.latest();
  competing.change(vacant, successor.issuer);
  competing.update(competing.latest(), 2, roster(2));
  const advancedHead = competing.latest();
  for (const wrong of [
    initial,
    { ...advancedHead, log: [{ ...a.evidence, challenge: revised.evidence.challenge }] },
    { ...advancedHead, path: ["change", "claim", "change", "update"] as const },
    { ...advancedHead, serial: advancedHead.serial + 1 },
    { ...advancedHead, reviews: [a.stage] },
  ]) {
    head = wrong;
    assert.throws(() => open(spent), denied);
    assert.throws(() => first.latest(), denied);
  }
  head = advancedHead;
  assert.throws(() => openRosterRecovery(policy, [a.stage], authority), denied);
  const active = open(spent);
  assert.throws(() => active.claim("c", revised.grant, revised.challenge), denied);
  active.copy(advancedHead);
  assert.throws(() => active.claim("c", reused.grant, reused.challenge), denied);
  const token = active.claim("c", revised.grant, revised.challenge);
  active.copy(active.latest());
  const other = open(advancedHead);
  other.copy(other.latest());
  assert.throws(() => other.dispatch(token), denied);
  other.change(other.latest(), null);
  const retired = other.latest();
  assert.throws(() => active.dispatch(token), denied);
  now = a.grant.expires;
  const recovered = open(spent);
  recovered.copy(retired);
  assert.deepEqual(recovered.latest().log, [a.evidence, revised.evidence]);
  assert.equal(recovered.latest().issuer, null);
  assert.throws(() => recovered.change(retired, original.issuer), denied);
  now = issued;
}

const dir = mkdtempSync(join(tmpdir(), "sv-roster-recovery-"));
mock.method(Date, "now", () => now * 1000);
try {
  const f = await fixtures();
  checkBoundaries(f);
  checkReopen(f);
  let total = 0;
  for (const [name, ...actions] of runs) total += replay(dir, name, actions, f);
  console.log(`Compared ${total} roster recovery states across ${runs.length} traces.`);
} finally {
  mock.reset();
  rmSync(dir, { recursive: true, force: true });
}
