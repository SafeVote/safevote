// Each pending roll owns four ephemeral devices until approval or retirement.
import assert from "node:assert/strict";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { verifiedWindow } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { item } from "./helpers.ts";

const authorities = createTestAuthorities();
const original = {
  ...freshTestProposal(),
  schedule: { opens: 100, closes: 200, publicUntil: 300, archiveUntil: 400 },
};
const mutable = {
  ...original,
  schedule: { ...original.schedule },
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
mutable.schedule.opens++;
mutable.schedule.archiveUntil++;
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
  assert.notEqual(review.schedule, original.schedule);
  assert(Object.isFrozen(review.schedule));
  assert.equal(Reflect.set(review.schedule, "closes", 123), false);
  review.salt.fill(0);
  item(review.registrations, 0).handle.fill(0);
  assert.deepEqual(pending.proposal, original);
  const approved = { ...pending.scope };
  const attempt = pending.enroll(approved, () => true);
  approved.definition = "00".repeat(32);
  const duplicate = assert.rejects(
    pending.enroll(approved, () => true),
    /roll-unavailable/,
  );
  const [roll] = await Promise.all([attempt, duplicate]);
  try {
    assert.deepEqual(roll.keys.scope, pending.scope);
    await assert.rejects(
      pending.enroll(pending.scope, () => true),
      /roll-unavailable/,
    );
    // Ownership has transferred. Retiring a stale pending view cannot stop
    // the accepted devices, and no changed caller buffer reached setup.
    await pending.close();
    const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
    assert.equal(election.pins.definition, pending.scope.definition);
    assert.equal(election.pins.election, pending.scope.code);
    assert.deepEqual(await verifiedWindow(election.pins, election.history), {
      opens: original.schedule.opens,
      closes: original.schedule.closes,
    });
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
    await assert.rejects(
      rejected.enroll(wrong, () => true),
      /unverified-enrollment/,
    );
    await assert.rejects(
      rejected.enroll(rejected.scope, () => true),
      /roll-unavailable/,
    );
  } finally {
    await rejected.close();
  }
}
// A failed durable claim must retire the pending devices before any of
// their signing requests escape. Retrying with a permissive port cannot help.
const denied = await prepareTestRoll(original, authorities);
let claims = 0;
await assert.rejects(
  denied.enroll(denied.scope, (scope, challenge) => {
    claims++;
    assert.deepEqual(scope, denied.scope);
    assert.equal(challenge.length, 32);
    throw Error("journal-unavailable");
  }),
  /journal-unavailable/,
);
assert.equal(claims, 1);
await assert.rejects(
  denied.enroll(denied.scope, () => true),
  /roll-unavailable/,
);
await denied.close();
const cancelled = await prepareTestRoll(original, authorities);
await Promise.all([cancelled.close(), cancelled.close()]);
await assert.rejects(
  cancelled.enroll(cancelled.scope, () => true),
  /roll-unavailable/,
);
const interrupted = await prepareTestRoll(original, authorities);
const active = assert.rejects(
  interrupted.enroll(interrupted.scope, () => true),
  /roll-unavailable/,
);
await Promise.all([interrupted.close(), active]);
await assert.rejects(
  interrupted.enroll(interrupted.scope, () => true),
  /roll-unavailable/,
);
const demo = await openTestRoll(original, authorities);
await demo.close();
await assert.rejects(demo.bind(demo.keys.scope.code), /roll-unavailable/);
console.log(
  "Pending roll: immutable proposal review, exact approval, one handoff, cancellation and replay refusal",
);
