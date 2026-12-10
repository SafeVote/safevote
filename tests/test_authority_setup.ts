// Test authority rotation and failure against the same Lean setup used by
// make dev. The deployment owns the callbacks. No private keys enter setup.
import assert from "node:assert/strict";
import { createTestAuthorities, type TestAuthorities } from "../remote/format2/authorities.ts";
import { createCheckpointSigner } from "../remote/format2/checkpoint.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import {
  enrollmentScope,
  provisionTestElection,
  type TestProposal,
} from "../remote/format2/setup.ts";
import { consumeEnrollment } from "../remote/format2/enrollment-proof.ts";
import { frame, setupReport, verifyHead } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";

const authorities = createTestAuthorities();
function customProposal() {
  const fresh = freshTestProposal();
  return {
    ...fresh,
    title: "Brookside community vote",
    question: "Should the town extend library hours?",
    // Leave a gap so a changed handle is still in strict byte order.
    registrations: fresh.registrations.map(({ style }, i) => ({
      style,
      handle: Buffer.alloc(32, 16 * (i + 1)),
    })),
  };
}
const proposal = customProposal();
async function nextRoll(reviewed: TestProposal = proposal, ports: TestAuthorities = authorities) {
  const roll = await openTestRoll(reviewed, ports);
  try {
    return roll.keys;
  } finally {
    await roll.close();
  }
}
// Independently frame one proposal. Review exposes no signing requests, and
// no later operation may proceed with missing or altered possession evidence.
const approved = await nextRoll();
const evidence = consumeEnrollment(approved.scope, approved);
const inputs = [
  Buffer.from(proposal.title),
  Buffer.from(proposal.question),
  Buffer.of(0),
  proposal.salt,
  ...proposal.registrations.flatMap(({ handle, style }) => [handle, Buffer.from(style)]),
  authorities.issuer.row.publicKey,
  authorities.issuer.record.publicKey,
  authorities.reviewer.row.publicKey,
  authorities.reviewer.record.publicKey,
  authorities.intake.publicKey,
  authorities.witness.publicKey,
  authorities.witnessRecord.publicKey,
  authorities.authority.row.publicKey,
  authorities.authority.record.publicKey,
  authorities.east.row.publicKey,
  authorities.east.record.publicKey,
  authorities.west.row.publicKey,
  authorities.west.record.publicKey,
  ...evidence.keys,
];
const wire = (fields: readonly Uint8Array[]) => Buffer.concat(fields.map((field) => frame(field)));
const review = wire(inputs);
assert.deepEqual(await setupReport(undefined, "review-test", review), {
  definition: approved.scope.definition,
  roll: approved.scope.roll,
  election: approved.scope.code,
});
await assert.rejects(setupReport(undefined, "prepare-test", review), /invalid-wire/);
const changedProof = Buffer.from(evidence.proof);
changedProof[4] = changedProof.readUInt8(4) ^ 1;
await assert.rejects(
  setupReport(undefined, "prepare-test", Buffer.concat([review, changedProof])),
  /enrollment\.signature/,
);
for (const [index, invalid] of [
  [0, Buffer.from("   ")],
  [1, Buffer.of(0xff)],
  [1, Buffer.alloc(257, 65)],
  [2, Buffer.of(1)],
  [2, Buffer.of(2)],
  [2, Buffer.alloc(33)],
  [2, Buffer.alloc(34)],
  [3, Buffer.alloc(31)],
  [4, item(inputs, 6)],
  [5, Buffer.from("side")],
] as const) {
  await assert.rejects(
    setupReport(undefined, "review-test", wire(inputs.with(index, invalid))),
    /invalid-wire|limits\.exceeded|roll\.order/,
  );
}
await assert.rejects(
  setupReport(undefined, "review-test", Buffer.concat([review, evidence.proof])),
  /invalid-wire/,
);

// The schedule frame is mandatory even in manual mode. The old packet
// without it must not be interpreted as a request for a manual election.
await assert.rejects(
  setupReport(undefined, "review-test", wire(inputs.toSpliced(2, 1))),
  /invalid-wire/,
);
const schedule = {
  opens: 0x100000001,
  closes: 0x100000101,
  publicUntil: 0x100000201,
  archiveUntil: Number.MAX_SAFE_INTEGER,
};
// An independent big-endian vector includes seconds above 32 bits.
const scheduledFrame = Buffer.from(
  "01000000010000000100000001000001010000000100000201001fffffffffffff",
  "hex",
);
const scheduled = { ...proposal, schedule };
const reviewed = await enrollmentScope(scheduled, authorities, evidence.keys);
assert.notEqual(reviewed.definition, approved.scope.definition);
assert.notEqual(reviewed.code, approved.scope.code);
assert.deepEqual(
  await setupReport(undefined, "review-test", wire(inputs.with(2, scheduledFrame))),
  {
    definition: reviewed.definition,
    roll: reviewed.roll,
    election: reviewed.code,
  },
);
for (const change of [
  { opens: 20 },
  { opens: schedule.closes },
  { closes: schedule.opens - 1 },
  { publicUntil: schedule.closes - 1 },
  { archiveUntil: schedule.publicUntil - 1 },
]) {
  await assert.rejects(
    enrollmentScope(
      { ...proposal, schedule: { ...schedule, ...change } },
      authorities,
      evidence.keys,
    ),
    /definition\.invalid/,
  );
}
await enrollmentScope(
  { ...proposal, schedule: { opens: 21, closes: 22, publicUntil: 22, archiveUntil: 22 } },
  authorities,
  evidence.keys,
);
for (const invalid of [
  undefined,
  null,
  {},
  [],
  { ...schedule, extra: 1 },
  { ...schedule, opens: "21" },
  { ...schedule, closes: -1 },
  { ...schedule, publicUntil: 30.5 },
  { ...schedule, archiveUntil: Number.MAX_SAFE_INTEGER + 1 },
]) {
  await assert.rejects(
    // @ts-expect-error A malformed schedule may arrive from an untyped caller.
    enrollmentScope({ ...proposal, schedule: invalid }, authorities, evidence.keys),
    /invalid-wire/,
  );
}

const bad = await nextRoll();
await assert.rejects(
  provisionTestElection(
    bad,
    {
      ...authorities,
      intake: { ...authorities.intake, publicKey: Buffer.alloc(2048) },
    },
    proposal,
  ),
  /invalid-authority-key/,
);
await assert.rejects(provisionTestElection(bad, authorities, proposal), /unverified-enrollment/);

// Guard every authority callback, including the two checkpoint ports.
// A different but well-formed plan must fail before anyone signs it.
let earlyCalls = 0;
function guarded({ publicKey }: { readonly publicKey: Uint8Array }) {
  return {
    publicKey,
    async sign(): Promise<never> {
      earlyCalls++;
      throw Error("premature-signature");
    },
  };
}
function guardedPair(pair: TestAuthorities["issuer"]) {
  return { row: guarded(pair.row), record: guarded(pair.record) };
}
const blocked = {
  issuer: guardedPair(authorities.issuer),
  reviewer: guardedPair(authorities.reviewer),
  east: guardedPair(authorities.east),
  west: guardedPair(authorities.west),
  authority: guardedPair(authorities.authority),
  intake: guarded(authorities.intake),
  witness: guarded(authorities.witness),
  witnessRecord: guarded(authorities.witnessRecord),
};
for (const field of ["title", "question", "style", "handle", "salt", "authority"]) {
  const changed = customProposal();
  const ports = { ...blocked };
  const token = await nextRoll(changed, ports);
  const first = item(changed.registrations, 0);
  switch (field) {
    case "title":
      changed.title = "A different town vote";
      break;
    case "question":
      changed.question = "Should the town extend pool hours?";
      break;
    case "style":
      first.style = first.style === "west" ? "east" : "west";
      break;
    case "handle":
      first.handle.fill(17);
      break;
    case "salt":
      changed.salt.set([changed.salt[0] === 0 ? 1 : 0]);
      break;
    case "authority":
      ports.intake = guarded(createCheckpointSigner());
      break;
  }
  await assert.rejects(
    provisionTestElection(token, ports, changed),
    /enrollment\.signature/,
    field,
  );
  assert.equal(earlyCalls, 0, field);
}

// Change one approved field at a time while preserving a valid ordering.
// Both directions of the manual/scheduled switch must also require approval.
for (const changed of [
  proposal,
  { ...scheduled, title: "A new vote" },
  { ...scheduled, question: "A different question?" },
  { ...scheduled, schedule: { ...schedule, opens: schedule.opens - 1 } },
  { ...scheduled, schedule: { ...schedule, closes: schedule.closes - 1 } },
  { ...scheduled, schedule: { ...schedule, publicUntil: schedule.publicUntil - 1 } },
  { ...scheduled, schedule: { ...schedule, archiveUntil: schedule.archiveUntil - 1 } },
]) {
  const token = await nextRoll(scheduled, blocked);
  await assert.rejects(provisionTestElection(token, blocked, changed), /enrollment\.signature/);
}
await assert.rejects(
  provisionTestElection(await nextRoll(proposal, blocked), blocked, scheduled),
  /enrollment\.signature/,
);
assert.equal(earlyCalls, 0);

const calls: string[] = [];
const refusing = {
  ...authorities.east.row,
  async sign(kind: string): Promise<Uint8Array> {
    calls.push(kind);
    throw Error("authority-offline");
  },
};
await assert.rejects(
  provisionTestElection(
    await nextRoll(),
    {
      ...authorities,
      east: { ...authorities.east, row: refusing },
      west: {
        ...authorities.west,
        row: { ...refusing, publicKey: authorities.west.row.publicKey },
      },
    },
    proposal,
  ),
  /authority-offline/,
);
assert.deepEqual(calls, ["ceremony-commit"]);

// Replace one callback's public key after the call, and change its function
// on the input object. Neither change may affect an in-flight ceremony.
const roll = await nextRoll();
function checkedIssuer(port: "row" | "record", expected: string) {
  const original = authorities.issuer[port];
  return {
    publicKey: Buffer.from(original.publicKey),
    async sign(kind: string, message: Uint8Array, scope: string) {
      assert.equal(scope, expected);
      return original.sign(kind, message, scope);
    },
  };
}
const mutable = checkedIssuer("record", roll.scope.definition);
const result = provisionTestElection(
  roll,
  {
    ...authorities,
    issuer: { row: checkedIssuer("row", roll.scope.code), record: mutable },
  },
  proposal,
);
mutable.publicKey.fill(0);
mutable.sign = refusing.sign.bind(refusing);
const election = await result;
assert.equal((await verifyHead(election.pins, election.history)).size, 7);
assert(election.history.includes(proposal.title));
assert(election.history.includes(proposal.question));
assert.deepEqual(election.primary.handle, item(proposal.registrations, 0).handle);
assert.deepEqual(election.replacement.handle, election.primary.handle);
assert.deepEqual(election.second.handle, item(proposal.registrations, 2).handle);
assert.deepEqual(calls, ["ceremony-commit"]);
for (const voter of [election.primary, election.second, election.replacement])
  assert.deepEqual(new Set(Reflect.ownKeys(voter)), new Set(["handle", "credential"]));
console.log(
  "Setup bound the approved proposal and authorities before signing and retained the original role bindings.",
);
