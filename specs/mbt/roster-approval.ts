// The model starts after staging. Each caller verifies its own grant before
// either claims. Replies can be lost or delivered in the opposite order.
// Only Quint runs the weaker rules in lateTest and cachedTest.
import assert from "node:assert/strict";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { requestRosterApproval } from "../../remote/format2/roster-approval.ts";
import { openApprovalStore } from "../../remote/organizer/approval-store.ts";
import { openRosterGroup } from "../../remote/organizer/roster-authority.ts";
import { fieldsOf, item, itemsOf } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const pinned = { issuer: 1, election: 1, roster: 1, revision: 1 };
const a = { id: "a", code: 1, policy: pinned, signed: 1, challenge: 1 };
type Offer = typeof a;
const retry = { ...a, challenge: 2 };
const alias = { ...retry, id: "alias" };
const peer = { id: "b", code: 2, policy: { ...pinned, roster: 2 }, signed: 2, challenge: 2 };
const newer = { ...peer, policy: { ...peer.policy, revision: 2 } };
const independent = { ...peer, policy: { ...peer.policy, election: 2 } };
const otherIssuer = { ...peer, policy: { ...peer.policy, issuer: 2 } };

// ITF does not name the caller on a refusal. Supply each run's inputs
// independently and compare its entire state, including the other offer.
type Action = "a" | "b" | "lost-a" | "lost-b" | "ack-b" | "expire";
const runs: [string, Offer, ...Action[]][] = [
  ["retryTest", retry, "a", "lost-a", "b"],
  ["aliasTest", alias, "b", "a"],
  ["equalTest", peer, "a", "b"],
  ["reverseTest", newer, "b", "lost-b", "a"],
  ["twoPendingTest", newer, "a", "b", "ack-b", "lost-a"],
  ["issuerTest", otherIssuer, "a", "b"],
  ["electionTest", independent, "b", "a"],
  ["challengeTest", { ...independent, challenge: 1 }, "a", "b"],
  ["substitutedTest", { ...retry, policy: peer.policy }, "b"],
  ["scopeTest", { ...peer, signed: 1 }, "b"],
  ["omittedTest", { ...alias, signed: 0 }, "b"],
  ["expiredTest", peer, "expire", "a"],
  ["lateTest", retry, "a", "lost-a", "a"],
  ["cachedTest", newer, "b", "a"],
];

const integer = (n: number) => ({ "#bigint": String(n) });
function model(x: Offer) {
  const { issuer, election, roster, revision } = x.policy;
  return {
    id: x.id,
    code: integer(x.code),
    policy: {
      issuer: integer(issuer),
      election: integer(election),
      roster: integer(roster),
      revision: integer(revision),
    },
    signed: integer(x.signed),
    challenge: integer(x.challenge),
  };
}

function key() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  return { issuer: Buffer.from(x, "base64url").toString("hex"), privateKey };
}
const keys = [key(), key()];
const account = Buffer.alloc(32, 9).toString("base64url");
const digest = (s: string) => hash("sha256", s);
const scope = (code: number) => ({
  definition: digest("definition"),
  roll: digest("roll-" + code),
  code: digest("code-" + code),
});
function policy(p: Offer["policy"]) {
  return {
    issuer: item(keys, p.issuer - 1).issuer,
    reference: digest("election-" + p.election),
    roster: digest("roster-" + p.roster),
    revision: p.revision,
  };
}
const staged = (x: Offer) => policy(x.code === 1 ? pinned : x.policy);
const challenge = (x: Offer) => hash("sha256", "challenge-" + x.challenge, "buffer");

async function caller(path: string, x: Offer) {
  const supplied = x.signed ? policy(x.policy) : undefined;
  const request = supplied && (await requestRosterApproval(supplied, scope(x.signed)));
  const signature =
    request && sign(null, request.statement, item(keys, x.policy.issuer - 1).privateKey);
  const grant = request && signature && (await request.verify(signature));
  return {
    x,
    statement: request?.statement,
    signature,
    grant,
    db: openApprovalStore(path, false, supplied),
  };
}
type Committed = Pick<Awaited<ReturnType<typeof caller>>, "x" | "statement" | "signature">;

// The SQL journal is keyed by proposal, not by time. Check every staged
// row from a separate reader, in addition to comparing the commit order.
function checkDisk(path: string, proposals: Offer[], committed: Committed[]) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare("SELECT * FROM approvals ORDER BY id").all();
    assert.equal(rows.length, proposals.length);
    for (const [i, x] of proposals.entries()) {
      const p = staged(x);
      const spent = committed.find((c) => c.x.id === x.id);
      assert.deepEqual(
        { ...item(rows, i) },
        {
          id: x.id,
          reference: account,
          ...scope(x.code),
          approved: 1,
          poll_bound: 0,
          enrollment_open: spent ? 0 : 1,
          challenge: spent ? Uint8Array.from(challenge(spent.x)) : null,
          roster_signed: 1,
          roster_issuer: p.issuer,
          roster_reference: p.reference,
          roster_digest: p.roster,
          roster_revision: p.revision,
          roster_statement: spent?.statement ? Uint8Array.from(spent.statement) : null,
          roster_signature: spent?.signature ? Uint8Array.from(spent.signature) : null,
        },
      );
    }
  } finally {
    db.close();
  }
}

const issued = 1_800_000_007;
let now = issued;
async function replay(dir: string, name: string, b: Offer, actions: Action[]) {
  const states = trace(dir, "roster-approval", "rosterApproval", name);
  assert.equal(states.length, actions.length + 1);
  const path = join(dir, name + ".sqlite");
  const proposals = b.id === a.id ? [a] : [a, b];
  for (const x of proposals) {
    const db = openApprovalStore(path, true, staged(x));
    try {
      db.stage(x.id, account, scope(x.code));
      db.approve(x.id, account, scope(x.code));
    } finally {
      db.close();
    }
  }
  now = issued;
  const callers = { a: await caller(path, a), b: await caller(path, b) };
  const committed: Committed[] = [];
  const pending = new Set<string>();

  // These runs use independent elections. Compare the separate checkpoint
  // implementation to the same trace, including refusal of a repeated nonce.
  const group =
    name === "challengeTest" || name === "electionTest"
      ? openRosterGroup(
          path + ".group",
          proposals.map((x) => ({
            original: staged(x),
            reviews: [{ id: x.id, scope: scope(x.code), policy: staged(x) }],
          })),
          "create",
        )
      : undefined;
  const guards = group && {
    a: group.authority(staged(a).reference),
    b: group.authority(staged(b).reference),
  };

  function check(index: number, event: string) {
    checkDisk(path, proposals, committed);
    if (guards && group) {
      const heads = group.checkpoint();
      for (const who of ["a", "b"] as const) {
        const { x, signature, statement } = callers[who];
        const head = heads.find((s) => s.reference === staged(x).reference);
        assert(head && signature && statement);
        assert.equal(guards[who].hasPending(), pending.has(who));
        assert.deepEqual(
          head.log,
          committed
            .filter((c) => c.x === x)
            .map(() => ({
              id: x.id,
              scope: scope(x.code),
              policy: staged(x),
              challenge: challenge(x).toString("hex"),
              issued,
              claimed: issued,
              statement: statement.toString("hex"),
              signature: signature.toString("hex"),
            })),
        );
      }
    }
    const state = item(states, index);
    const audit = committed.map((c) => model(c.x));
    const replies = new Set(pending);
    // Both weakened models permit a final claim the real store must refuse.
    // The late model also omits the first durable write until acknowledgment.
    if ((name === "lateTest" || name === "cachedTest") && index === actions.length) {
      assert.equal(event, "refuse");
      event = "claim";
      replies.add("a");
      audit.push(model(a));
    }
    assert.deepEqual(
      {
        b: model(b),
        expired: now !== issued,
        event,
        pending: replies,
        disk: name === "lateTest" ? [] : audit,
        audit,
      },
      { ...state, pending: new Set(itemsOf(fieldsOf(state["pending"])["#set"])) },
      name + " state " + index,
    );
  }

  try {
    check(0, "start");
    for (const [i, action] of actions.entries()) {
      if (action === "expire") {
        assert(callers.a.grant);
        now = callers.a.grant.expires;
        check(i + 1, "expire");
      } else if (action === "a" || action === "b") {
        const c = callers[action];
        const { x } = c;
        let event = "claim";
        try {
          assert.equal(
            c.db.claimEnrollment(x.id, account, scope(x.code), challenge(x), c.grant),
            true,
          );
          committed.push({ x, statement: c.statement, signature: c.signature });
          pending.add(action);
        } catch (error) {
          assert(error instanceof Error);
          assert.equal(
            error.message,
            name === "scopeTest" || name === "expiredTest"
              ? "roster.unavailable"
              : "enrollment-unavailable",
          );
          event = "refuse";
        }
        if (guards) {
          const { grant } = c;
          assert(grant);
          const claim = () => guards[action].claim(x.id, grant, challenge(x));
          if (event === "claim") claim();
          else assert.throws(claim, /roster\.unavailable/);
        }
        check(i + 1, event);
      } else {
        const who = action === "lost-a" ? "a" : "b";
        assert(pending.delete(who));
        if (action !== "ack-b") {
          // Drop this connection and grant. A competing connection survives.
          callers[who].db.close();
          callers[who] = await caller(path, callers[who].x);
        }
        check(i + 1, action === "ack-b" ? "ack" : "lost");
      }
    }
  } finally {
    group?.close();
    callers.a.db.close();
    callers.b.db.close();
  }
  return states.length;
}

const dir = mkdtempSync(join(tmpdir(), "sv-roster-traces-"));
mock.method(Date, "now", () => now * 1000);
try {
  let total = 0;
  for (const [name, b, ...actions] of runs) total += await replay(dir, name, b, actions);
  console.log(`Replayed ${total} roster approval states across ${runs.length} traces.`);
} finally {
  mock.reset();
  rmSync(dir, { recursive: true, force: true });
}
