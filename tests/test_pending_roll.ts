// Each pending roll owns four ephemeral devices until approval or retirement.
import assert from "node:assert/strict";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { item } from "./helpers.ts";

const authorities = createTestAuthorities();
const original = freshTestProposal();
const mutable = {
  ...original,
  salt: Buffer.from(original.salt),
  registrations: original.registrations.map(({ handle, style }) => ({
    handle: Buffer.from(handle),
    style,
  })),
};
const intake = { ...authorities.intake, publicKey: authorities.intake.publicKey };
const preparing = prepareTestRoll(mutable, { ...authorities, intake });
// Change caller-owned buffers, list and fields during device startup.
mutable.title = "Substituted";
mutable.question = "Different question?";
mutable.salt.fill(0);
item(mutable.registrations, 0).handle.fill(0);
item(mutable.registrations, 1).style = "east";
mutable.registrations.length = 0;
intake.publicKey.fill(0);
const pending = await preparing;
try {
  assert.deepEqual(
    new Set(Reflect.ownKeys(pending)),
    new Set(["scope", "proposal", "enroll", "close"]),
  );
  assert(Object.isFrozen(pending.scope));
  const review = pending.proposal;
  assert.deepEqual(review, original);
  review.salt.fill(0);
  item(review.registrations, 0).handle.fill(0);
  assert.deepEqual(pending.proposal, original);
  const approved = { ...pending.scope };
  const attempt = pending.enroll(approved);
  approved.definition = "00".repeat(32);
  const duplicate = assert.rejects(pending.enroll(approved), /roll-unavailable/);
  const [roll] = await Promise.all([attempt, duplicate]);
  try {
    assert.deepEqual(roll.keys.scope, pending.scope);
    await assert.rejects(pending.enroll(pending.scope), /roll-unavailable/);
    // Ownership has transferred. Retiring a stale pending view cannot stop
    // the accepted devices, and no changed caller buffer reached setup.
    await pending.close();
    const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
    assert.equal(election.pins.definition, pending.scope.definition);
    assert.equal(election.pins.election, pending.scope.code);
    await roll.bind(election.pins.election);
  } finally {
    await roll.close();
  }
} finally {
  await pending.close();
}

for (const key of ["definition", "roll", "code"] as const) {
  const rejected = await prepareTestRoll(original, authorities);
  try {
    const wrong = { ...rejected.scope, [key]: "00".repeat(32) };
    await assert.rejects(rejected.enroll(wrong), /unverified-enrollment/);
    await assert.rejects(rejected.enroll(rejected.scope), /roll-unavailable/);
  } finally {
    await rejected.close();
  }
}
const cancelled = await prepareTestRoll(original, authorities);
await Promise.all([cancelled.close(), cancelled.close()]);
await assert.rejects(cancelled.enroll(cancelled.scope), /roll-unavailable/);
const interrupted = await prepareTestRoll(original, authorities);
const active = assert.rejects(interrupted.enroll(interrupted.scope), /roll-unavailable/);
await Promise.all([interrupted.close(), active]);
await assert.rejects(interrupted.enroll(interrupted.scope), /roll-unavailable/);
const demo = await openTestRoll(original, authorities);
await demo.close();
await assert.rejects(demo.bind(demo.keys.scope.code), /roll-unavailable/);
console.log(
  "Pending roll: immutable proposal review, exact approval, one handoff, cancellation and replay refusal",
);
