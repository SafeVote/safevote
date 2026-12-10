import assert from "node:assert/strict";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { createProposalSlot } from "../remote/format2/proposal.ts";
import type { ProposalInput } from "../remote/organizer/review-port.ts";

const issuer = "https://organizer.example";
const owner = Buffer.alloc(32, 7).toString("base64url");
const other = Buffer.alloc(32, 8).toString("base64url");
const authorities = createTestAuthorities();
const input: ProposalInput = {
  title: "Cedar County",
  question: "Should we open the library on weekends?",
  styles: ["east", "west", "east"],
};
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
    assert.equal(await port.propose(input), true);
    const fresh = next.pending();
    assert(fresh);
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
assert.equal(calls, 0);
console.log(
  "Proposal slot: exact organizer, one immutable pending roll, duplicate convergence and safe cancellation",
);
