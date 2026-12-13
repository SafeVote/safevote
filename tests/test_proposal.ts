import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { bindProposal } from "../remote/organizer/proposal.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { createProposalSlot } from "../remote/format2/proposal.ts";
import { parseRoster } from "../remote/format2/roster.ts";
import { proposalInput, reviewScope, type ProposalInput } from "../remote/organizer/review-port.ts";
import { item } from "./helpers.ts";

const issuer = "https://organizer.example";
const owner = Buffer.alloc(32, 7).toString("base64url");
const other = Buffer.alloc(32, 8).toString("base64url");
const authorities = createTestAuthorities();
const input: ProposalInput = {
  title: "Cedar County",
  question: "Should we open the library on weekends?",
  styles: ["east", "west", "east"],
};
const schedule = {
  opens: 1_900_000_000,
  closes: 1_900_000_100,
  publicUntil: 1_900_000_200,
  archiveUntil: 1_900_000_300,
};
const fields = ["opens", "closes", "publicUntil", "archiveUntil"] as const;
const pins = { definition: "11".repeat(32), roll: "22".repeat(32), code: "33".repeat(32) };
const malformedSchedules: unknown[] = [
  undefined,
  null,
  "manual",
  [],
  {},
  { ...schedule, extra: 0 },
];
for (const field of fields) {
  const { [field]: value, ...missing } = schedule;
  malformedSchedules.push(missing);
  for (const bad of [String(value), null, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    malformedSchedules.push({ ...schedule, [field]: bad });
}
for (const ballotProfile of [undefined, null, false, "mixed", { rp: "vote.example.test" }]) {
  assert.equal(proposalInput({ ...input, ballotProfile }), undefined);
  assert.equal(reviewScope({ ...pins, ballotProfile }), undefined);
}
const mixed = { ...input, ballotProfile: "mixed-test" } as const;
const openProposal = { ...input, tally: "open" } as const;
for (const extra of [
  { tally: undefined },
  { tally: "other" },
  { tally: "open", schedule },
  { tally: "open", ballotProfile: "mixed-test" },
  { allowOpenTally: true },
]) {
  assert.equal(proposalInput({ ...input, ...extra }), undefined);
  assert.equal(reviewScope({ ...pins, ...extra }), undefined);
}
assert.equal(proposalInput(Object.assign(Object.create({ tally: "open" }), input)), undefined);
for (const unsupported of [
  { rp: "vote.example.test" },
  { policy: "11".repeat(32) },
  { allowMixedTest: true },
]) {
  assert.equal(proposalInput({ ...mixed, ...unsupported }), undefined);
  assert.equal(reviewScope({ ...pins, ballotProfile: "mixed-test", ...unsupported }), undefined);
}
assert.equal(
  proposalInput(Object.assign(Object.create({ ballotProfile: "mixed-test" }), input)),
  undefined,
);
for (const malformed of malformedSchedules) {
  assert.equal(proposalInput({ ...input, schedule: malformed }), undefined);
  assert.equal(reviewScope({ ...pins, schedule: malformed }), undefined);
}
assert.equal(proposalInput({ ...input, ...schedule }), undefined);
assert.equal(reviewScope({ ...pins, ...schedule }), undefined);
for (const invalid of [
  "",
  "null",
  issuer + "/",
  "http://organizer.example",
  "https://user@organizer.example",
])
  assert.throws(() => createProposalSlot(invalid, owner, authorities), /invalid-issuer/);
for (const invalid of ["", owner + "=", owner.slice(1), "a".repeat(43)])
  assert.throws(() => createProposalSlot(issuer, invalid, authorities), /invalid-assignment/);

let opens = 0;
let calls = 0;
let available = true;
const ports = {
  ...authorities,
  intake: {
    get publicKey() {
      opens++;
      return available ? authorities.intake.publicKey : Buffer.of(0);
    },
    async sign(): Promise<never> {
      calls++;
      throw Error("unexpected-signature");
    },
  },
};
const slot = createProposalSlot(issuer, owner, ports);
const resolve = slot.resolve;
assert.equal(resolve(issuer, other), undefined);
assert.equal(resolve(issuer + "/", owner), undefined);
assert.equal(resolve("https://other.example", owner), undefined);
assert.equal(slot.pending(), undefined);
const portal = resolve(issuer, owner);
assert(portal);
assert.deepEqual(Reflect.ownKeys(portal), ["propose"]);
assert(Object.isFrozen(portal));
try {
  for (const change of [
    { title: "  " },
    { title: "a".repeat(257) },
    { question: "\u0000" },
    { question: "é".repeat(129) },
  ])
    assert.equal(await portal.propose({ ...input, ...change }), false);
  for (const styles of [
    [],
    ["east", "west"],
    ["east", "west", "east", "east"],
    ["east", "north", "west"],
  ]) {
    // @ts-expect-error Check the boundary even when the caller has no TypeScript types.
    assert.equal(await portal.propose({ ...input, styles }), false);
  }
  assert.equal(await portal.propose(mixed), false);
  assert.equal(await portal.propose(openProposal), false);
  assert.equal(opens, 0);
  const mutable = { ...input, styles: [...input.styles] };
  const proposed = portal.propose(mutable);
  mutable.title = "Changed during startup";
  mutable.question = "A different question?";
  mutable.styles.fill("west");
  const repeated = portal.propose(input);
  const changed = portal.propose(mutable);
  assert.equal(slot.pending(), undefined);
  assert.deepEqual(await Promise.all([proposed, repeated, changed]), [true, true, false]);
  const pending = slot.pending();
  assert(pending);
  const view = pending.proposal;
  assert.equal(view.title, input.title);
  assert.equal(view.question, input.question);
  assert.deepEqual(
    view.registrations.map((r) => r.style),
    input.styles,
  );
  assert.equal(view.salt.length, 32);
  const handles = view.registrations.map((r) => Buffer.from(r.handle).toString("hex"));
  assert.equal(new Set(handles).size, 3);
  assert.deepEqual(handles, handles.toSorted());
  for (const change of [{ title: "Changed" }, { question: "Different?" }])
    assert.equal(await portal.propose({ ...input, ...change }), false);
  assert.equal(await portal.propose({ ...input, styles: ["west", "west", "east"] }), false);
  assert.equal(await portal.propose({ ...input, styles: [...input.styles] }), true);
  assert.equal(await portal.propose({ ...input, schedule }), false);
  assert.equal(opens, 1);
  assert.equal(slot.pending(), pending);

  const next = createProposalSlot("http://localhost:3000", owner, ports);
  try {
    const port = next.resolve("http://localhost:3000", owner);
    assert(port);
    available = false;
    await assert.rejects(port.propose(input), /invalid-authority-key/);
    assert.equal(next.pending(), undefined);
    available = true;
    const original = { ...schedule };
    const scheduled = port.propose({ ...input, schedule: original });
    original.opens++;
    const duplicate = port.propose({ ...input, schedule: { ...schedule } });
    assert.deepEqual(await Promise.all([scheduled, duplicate]), [true, true]);
    const opened = opens;
    assert.equal(await port.propose(input), false);
    for (const field of fields)
      assert.equal(
        await port.propose({ ...input, schedule: { ...schedule, [field]: schedule[field] + 1 } }),
        false,
      );
    assert.equal(await port.propose({ ...input, schedule }), true);
    assert.equal(opens, opened);
    const fresh = next.pending();
    assert(fresh);
    assert.deepEqual(fresh.proposal.schedule, schedule);
    assert(Object.isFrozen(fresh.proposal.schedule));
    assert.notDeepEqual(fresh.proposal.salt, view.salt);
    assert.notDeepEqual(fresh.proposal.registrations, view.registrations);
    assert.notEqual(fresh.scope.roll, pending.scope.roll);
  } finally {
    await next.close();
  }

  const closing = slot.close();
  assert.equal(closing, slot.close());
  await closing;
  assert.equal(resolve(issuer, owner), undefined);
  assert.equal(slot.pending(), undefined);
  assert.equal(await portal.propose(input), false);
  await assert.rejects(
    pending.enroll(pending.scope, () => true),
    /roll-unavailable/,
  );
} finally {
  await slot.close();
}

// Lose the caller during device startup. There must be no published roll or
// leaked device, even when an identical second request already joined it.
const cancelled = createProposalSlot(issuer, owner, ports);
const submit = cancelled.resolve(issuer, owner);
assert(submit);
const first = submit.propose(input);
const duplicate = submit.propose(input);
await cancelled.close();
assert.deepEqual(await Promise.all([first, duplicate]), [false, false]);
assert.equal(cancelled.pending(), undefined);
assert.equal(await submit.propose(input), false);

// Only the supervisor's authenticated copy can choose the handles. The form
// must agree with the style of every row, even when the totals are unchanged.
function rosterFile(a: string, b: string, c: string) {
  return Buffer.from(`safevote-test-roster-v1\n${a} east\n${b} west\n${c} east\n`);
}
const a = "01".repeat(32);
const b = "02".repeat(32);
const c = "03".repeat(32);
const file = rosterFile(a, b, c);
const approved = parseRoster(file, hash("sha256", file));
const substituted = Object.freeze({
  ...approved,
  registrations: approved.registrations.map((row) => ({ ...row, handle: c })),
});
for (const forged of [substituted, { ...approved }])
  assert.throws(
    () => createProposalSlot(issuer, owner, ports, undefined, forged),
    /invalid-roster/,
  );
// @ts-expect-error An explicit null from an untyped caller must never select generated handles.
assert.throws(() => createProposalSlot(issuer, owner, ports, undefined, null), /invalid-roster/);

async function approvedProposal() {
  const before = opens;
  const selected = createProposalSlot(issuer, owner, ports, undefined, approved);
  try {
    file.fill(0);
    assert.equal(Reflect.set(item(approved.registrations, 0), "handle", c), false);
    assert.equal(Reflect.set(approved.registrations, 1, item(approved.registrations, 2)), false);
    const port = selected.resolve(issuer, owner);
    assert(port);
    const mismatched: ProposalInput = { ...input, styles: ["west", "east", "east"] };
    assert.equal(await port.propose(mismatched), false);
    for (const styles of [
      ["west", "west", "east"],
      ["east", "east", "east"],
      ["east", "west", "west"],
    ] as const)
      assert.equal(await port.propose({ ...input, styles }), false);
    assert.equal(selected.pending(), undefined);
    assert.equal(opens, before);

    const styles = [...input.styles];
    const starting = port.propose({ ...input, styles });
    styles.fill("west");
    const results = await Promise.all([
      starting,
      port.propose(input),
      port.propose(mismatched),
      port.propose({ ...input, title: "Other" }),
    ]);
    assert.deepEqual(results, [true, true, false, false]);
    const ready = selected.pending();
    assert(ready);
    const view = ready.proposal;
    item(view.registrations, 0).handle.fill(255);
    assert.equal(await port.propose(input), true);
    assert.equal(selected.pending(), ready);
    assert.equal(opens, before + 1);
    const rows = ready.proposal.registrations;
    assert.deepEqual(
      rows.map((row) => row.style),
      input.styles,
    );
    assert.deepEqual(
      rows.map((row) => Buffer.from(row.handle).toString("hex")),
      [a, b, c],
    );
    return ready.proposal.salt;
  } finally {
    await selected.close();
  }
}
assert.notDeepEqual(await approvedProposal(), await approvedProposal());

// The digest authenticates the order supplied. Only Lean judges whether
// that order is valid. A rejected attempt must never fall back to a new roll.
for (const bad of [rosterFile(b, a, c), rosterFile(a, b, b)]) {
  const roster = parseRoster(bad, hash("sha256", bad));
  const selected = createProposalSlot(issuer, owner, ports, undefined, roster);
  try {
    const port = selected.resolve(issuer, owner);
    assert(port);
    const before: number = opens;
    await Promise.all([
      assert.rejects(port.propose(input), /^Error: roll\.order$/),
      assert.rejects(port.propose(input), /^Error: roll\.order$/),
    ]);
    assert.equal(opens, before + 1);
    assert.equal(selected.pending(), undefined);
    await assert.rejects(port.propose(input), /^Error: roll\.order$/);
    assert.equal(selected.pending(), undefined);
  } finally {
    await selected.close();
  }
}
// The operator capability permits the choice. The proposal, every replay and
// the consent operation must still name the same profile and schedule.
const folder = mkdtempSync(join(tmpdir(), "safevote-profile-review-"));
const journal = join(folder, "approvals.sqlite");
const optIn = createProposalSlot(issuer, owner, ports, undefined, undefined, {
  allowMixedTest: true,
});
const db = openApprovalStore(journal);
try {
  const binding = bindProposal(optIn, db, "test-profile", issuer, owner);
  assert.equal(binding.propose(issuer, other), undefined);
  const proposer = binding.propose(issuer, owner);
  assert.equal(proposer?.allowMixedTest, true);
  assert(proposer);
  assert.equal(await proposer.propose({ ...mixed, schedule }), true);
  const pending = optIn.pending();
  assert(pending);
  assert.equal(pending.proposal.ballotProfile, "mixed-test");
  assert.equal(await proposer.propose({ ...input, schedule }), false);
  assert.equal(await proposer.propose(mixed), false);
  assert.equal(await proposer.propose({ ...mixed, schedule }), true);
  const review = binding.review(issuer, owner);
  assert(review);
  assert.equal(review.read().ballotProfile, "mixed-test");
  assert.equal(review.read().approved, false);
  const claim = { ...pending.scope, schedule, ballotProfile: "mixed-test" } as const;
  assert.equal(review.approve({ ...pending.scope, schedule }), undefined);
  assert.equal(review.approve({ ...pending.scope, ballotProfile: "mixed-test" }), undefined);
  assert.throws(() => binding.approvedScope(), /approval-required/);
  assert.equal(review.approve(claim)?.approved, true);
  const reopened = openApprovalStore(journal, false);
  try {
    const replay = bindProposal(optIn, reopened, "test-profile", issuer, owner);
    const freshReview = replay.review(issuer, owner);
    assert(freshReview);
    assert.deepEqual(freshReview.read(), review.read());
    assert.equal(freshReview.approve({ ...pending.scope, schedule }), undefined);
    assert.equal(freshReview.approve(claim)?.approved, true);
    assert.deepEqual(replay.approvedScope(), pending.scope);
  } finally {
    reopened.close();
  }
} finally {
  await optIn.close();
  db.close();
  rmSync(folder, { recursive: true, force: true });
}
assert.equal(calls, 0);
const openFolder = mkdtempSync(join(tmpdir(), "safevote-open-review-"));
const openStore = openApprovalStore(join(openFolder, "approvals.sqlite"));
const openSlot = createProposalSlot(issuer, owner, ports, undefined, undefined, {
  allowOpenTally: true,
});
try {
  const binding = bindProposal(openSlot, openStore, "open", issuer, owner);
  const proposer = binding.propose(issuer, owner);
  assert(proposer?.allowOpenTally);
  assert.equal(proposer.allowMixedTest, undefined);
  assert.equal(await proposer.propose(openProposal), true);
  assert.equal(await proposer.propose(input), false);
  assert.equal(await proposer.propose(openProposal), true);
  const pending = openSlot.pending();
  const review = binding.review(issuer, owner);
  assert(pending && review);
  assert.equal(pending.proposal.tally, "open");
  assert.equal(review.read().tally, "open");
  assert.equal(review.approve(pending.scope), undefined);
  assert.throws(() => binding.approvedScope(), /approval-required/);
  const consent = review.approve({ ...pending.scope, tally: "open" });
  assert.equal(consent?.approved, true);
  assert.equal(consent?.tally, "open");
  assert.equal(review.approve(pending.scope), undefined);
  assert.deepEqual(binding.approvedScope(), pending.scope);
  assert.equal(calls, 0);
} finally {
  await openSlot.close();
  openStore.close();
  rmSync(openFolder, { recursive: true, force: true });
}
console.log(
  "Proposal slot: exact organizer and roster, Lean ordering, duplicate convergence and safe cancellation",
);
