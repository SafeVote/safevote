// A separately owned device occupies only slot 2. The organizer is given
// public bytes and a possession-proof exchange, never its ballot signer.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestDevice } from "../remote/format2/device.ts";
import {
  freshTestProposal,
  prepareTestRoll,
  type ExternalEnrollment,
  type TestRoll,
} from "../remote/format2/enrollment.ts";
import { prepareEnrollment } from "../remote/format2/enrollment-proof.ts";
import { createProposalSlot } from "../remote/format2/proposal.ts";
import {
  checkDeviceAssignment,
  checkReissue,
  frame,
  proposeReissue,
  verifyHead,
} from "../remote/format2/recording.ts";
import { parseRoster } from "../remote/format2/roster.ts";
import {
  enrollmentScope,
  provisionTestElection,
  type PublicElection,
} from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { bindProposal } from "../remote/organizer/proposal.ts";
import { item, itemsOf } from "./helpers.ts";
import { badWitness } from "./pending-fixture.ts";
import { decode, encode } from "./reference/cbor.ts";

// Deliberately differ from the organizer's default styles. The second
// participating voter is the third registration, after the quiet voter.
const registrations = [
  { handle: "31".repeat(32), style: "east" },
  { handle: "52".repeat(32), style: "west" },
  { handle: "73".repeat(32), style: "west" },
] as const;
const rosterFile = Buffer.from(
  "safevote-test-roster-v1\n" +
    registrations.map(({ handle, style }) => handle + " " + style + "\n").join(""),
);
const roster = parseRoster(
  rosterFile,
  "56fe2836c6347651edb505a019ab621f6f6ef188a5c8997ff25299f32a0f0895",
);

function expectedCredential(key: Uint8Array) {
  const result = encode({ depth: 16, size: 1 << 20 }, ["voter-hybrid", key, []]);
  assert(result.ok);
  return Buffer.from(result.bytes);
}

// Inspect the actual SVA1 leaves and credentials after Lean has audited them.
// This also checks the quiet voter, who has no returned assignment.
function checkIssued(history: Buffer, keys: readonly Buffer[]) {
  assert.equal(history.readUInt32BE(4), registrations.length);
  let at = 20 + history.readUInt32BE(16); // skip the framed SVD1
  function next() {
    const size = history.readUInt32BE(at);
    at += 4 + size;
    return history.subarray(at - size, at);
  }
  for (const [index, { handle, style }] of registrations.entries()) {
    const leaf = decode({ depth: 16, size: 1 << 20 }, next());
    assert(leaf.ok);
    const [issuedHandle, , issuedStyle] = itemsOf(leaf.value);
    assert(issuedHandle instanceof Uint8Array && Buffer.from(handle, "hex").equals(issuedHandle));
    assert.equal(issuedStyle, style);
    assert.deepEqual(next(), expectedCredential(item(keys, index)));
  }
  assert.equal(at, history.length);
}

async function checkAssignments(election: PublicElection, roll: TestRoll) {
  const { pins, history, primary, second, replacement, reissue, operators } = election;
  const { handle, credential } = second;
  const key = roll.second.publicKey;
  const check = (evidence: Buffer, account: typeof second, deviceKey: Buffer) =>
    checkDeviceAssignment(pins, evidence, account.handle, account.credential, deviceKey);
  await check(history, primary, roll.primary.publicKey);
  await check(history, second, key);
  await assert.rejects(check(history, second, roll.primary.publicKey), {
    message: "ballot.credential",
  });
  await assert.rejects(check(history, { ...primary, credential }, key), {
    message: "row.body-digest",
  });
  await assert.rejects(check(history, { ...second, handle: Buffer.alloc(32) }, key), {
    message: "ballot.handle",
  });
  await assert.rejects(check(badWitness(history), second, key), { message: "log.signature" });
  await assert.rejects(
    checkDeviceAssignment({ ...pins, definition: pins.election }, history, handle, credential, key),
    { message: "row.body-digest" },
  );
  await assert.rejects(
    checkDeviceAssignment({ ...pins, election: pins.definition }, history, handle, credential, key),
    { message: "lock.code" },
  );

  // A genuine witnessed reissue makes the new key current. It still cannot
  // be presented as the original key, even before the first ballot.
  const proposal = await proposeReissue(pins, history, reissue, replacement.credential);
  const note = Buffer.from(await operators.witness(proposal.checkpoint));
  const changed = await checkReissue(pins, history, reissue, replacement.credential, note);
  assert.equal(changed.handle, primary.handle.toString("hex"));
  assert.deepEqual(replacement.handle, primary.handle);
  await check(changed.history, second, key);
  await assert.rejects(check(changed.history, replacement, roll.replacement.publicKey), {
    message: "ballot.replacement",
  });
  await assert.rejects(check(changed.history, primary, roll.primary.publicKey), {
    message: "row.body-digest",
  });

  // Sign the reverse change with the same two authorities. The original
  // bytes now match the current credential again, but the history is A→B→A.
  const statement = [
    primary.handle,
    Buffer.from(changed.newCredential, "hex"),
    Buffer.from(changed.oldCredential, "hex"),
    "void-earlier",
    "lost",
  ];
  const limits = { depth: 16, size: 1 << 20 };
  const request = encode(limits, [Buffer.from(pins.election, "hex"), "roll-amend", 1n, statement]);
  assert(request.ok);
  const message = Buffer.concat([Buffer.from("sv2/id\0"), request.bytes]);
  const signatures = await Promise.all(
    [authorities.issuer, authorities.reviewer].map(({ row }) =>
      row.sign("roll-amend", message, pins.election),
    ),
  );
  const body = encode(limits, [...statement, signatures]);
  assert(body.ok);
  const reverse = Buffer.from(body.bytes);
  const restore = await proposeReissue(pins, changed.history, reverse, primary.credential);
  const restored = await checkReissue(
    pins,
    changed.history,
    reverse,
    primary.credential,
    Buffer.from(await operators.witness(restore.checkpoint)),
  );
  assert.equal(restored.newCredential, changed.oldCredential);
  await assert.rejects(check(restored.history, primary, roll.primary.publicKey), {
    message: "ballot.replacement",
  });
  await check(restored.history, second, key);

  // Exercise the native framing directly, including checks the host can
  // reject before launching the verifier.
  function cli(input: Buffer, refusal?: string, mode = "test") {
    const reply = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["check-device-assignment", mode, pins.definition, pins.election],
      input,
    );
    assert.ifError(reply.error);
    assert.equal(reply.signal, null);
    assert.equal(reply.stderr.length, 0);
    assert.equal(reply.status, refusal ? 1 : 0);
    assert.equal(
      reply.stdout.toString(),
      refusal ? "refuse " + refusal + "\n" : '{"check":"assigned"}\n',
    );
  }
  const fields = [history, handle, credential, key].map((part) => frame(part));
  const packet = Buffer.concat(fields);
  cli(packet);
  // Live mode exits before reading a packet, so a pipe write can fail first.
  cli(Buffer.alloc(0), "invalid-arguments", "live");
  cli(packet.subarray(0, -1), "invalid-wire");
  cli(Buffer.concat([packet, Buffer.of(0)]), "invalid-wire");
  for (const [i, limit] of [16 * 1024 * 1024, 32, 1024 * 1024, 2049].entries()) {
    cli(Buffer.concat(fields.with(i, Buffer.alloc(4))), "invalid-wire");
    const tooLong = Buffer.alloc(4);
    tooLong.writeUInt32BE(limit + 1);
    cli(Buffer.concat(fields.with(i, tooLong)), "limits.exceeded");
  }
  cli(Buffer.concat(fields.with(1, frame(handle.subarray(1)))), "invalid-wire");
  cli(Buffer.concat(fields.with(3, frame(key.subarray(1)))), "invalid-wire");
}

const authorities = createTestAuthorities();
const issuer = "https://organizer.example";
const owner = randomBytes(32).toString("base64url");
const id = "second";
const dir = mkdtempSync(join(tmpdir(), "sv-external-enrollment-"));
const store = openApprovalStore(join(dir, "approvals.sqlite"));
const holder = await openTestDevice();
try {
  let issued: Buffer | undefined;
  const enrollmentKeys: Buffer[] = [];
  let requests = 0;
  const publicKey = holder.publicKey;
  const external: ExternalEnrollment = {
    publicKey,
    async enroll(scope, message, challenge, keys) {
      requests++;
      assert(issued?.equals(challenge));
      assert.equal(keys.length, 4);
      assert(holder.publicKey.equals(item(keys, 2)));
      enrollmentKeys.push(...keys.map((key) => Buffer.from(key)));
      const expected = await prepareEnrollment(scope, challenge, keys);
      assert(item(expected, 2).equals(message));
      await assert.rejects(holder.enroll(scope, item(expected, 0)), /device-refused/);
      const response = holder.enroll(scope, message);
      // The holder may release its own buffers before the organizer finishes.
      challenge.fill(0);
      message.fill(0);
      for (const key of keys) key.fill(0);
      return response;
    },
  };
  const slot = createProposalSlot(issuer, owner, authorities, external, roster);
  try {
    const portal = bindProposal(slot, store, id, issuer, owner);
    const port = portal.propose(issuer, owner);
    assert(port);
    const labels = { title: "Library", question: "Open on Sundays?" };
    assert.equal(await port.propose({ ...labels, styles: ["west", "west", "east"] }), false);
    assert.equal(slot.pending(), undefined);
    assert.equal(portal.review(issuer, owner), undefined);
    const proposal = port.propose({ ...labels, styles: registrations.map((r) => r.style) });
    publicKey.fill(0);
    assert(await proposal);
    assert.equal(requests, 0);
    const pending = slot.pending();
    const review = portal.review(issuer, owner);
    assert(pending && review);
    assert.deepEqual(review.read().registrations, registrations);
    // The public roster digest cannot stand in for the approval of a salted
    // roll binding all of the actual enrollment keys.
    assert.equal(review.approve({ ...pending.scope, roll: roster.code }), undefined);
    assert.throws(() => portal.approvedScope(), /approval-required/);
    assert(review.approve(pending.scope)?.approved);
    const approved = portal.approvedScope();
    const roll = await pending.enroll(approved, (scope, challenge) => {
      assert.equal(requests, 0);
      assert.deepEqual(scope, approved);
      issued = Buffer.from(challenge);
      const claimed = store.claimEnrollment(id, owner, scope, challenge);
      challenge.fill(0);
      return claimed;
    });
    try {
      assert.equal(requests, 1);
      await assert.rejects(
        pending.enroll(approved, () => true),
        /roll-unavailable/,
      );
      const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
      assert.deepEqual(roll.keys.scope, approved);
      // Hold the salt and all four keys fixed. Changing only the second
      // voter's style must produce a different roll and invalidate approval.
      const original = pending.proposal;
      const altered = await enrollmentScope(
        {
          ...original,
          registrations: original.registrations.with(2, {
            handle: item(original.registrations, 2).handle,
            style: "east",
          }),
        },
        authorities,
        enrollmentKeys,
      );
      assert.equal(altered.definition, approved.definition);
      assert.notEqual(altered.roll, approved.roll);
      assert.notEqual(altered.code, approved.code);
      assert.equal(review.approve(altered), undefined);
      assert.deepEqual(portal.approvedScope(), approved);
      assert.deepEqual(election.pins, { definition: approved.definition, election: approved.code });
      await verifyHead(election.pins, election.history);
      checkIssued(election.history, enrollmentKeys);
      await roll.bind(election.pins.election);
      const second = election.second;
      assert.equal(election.primary.handle.toString("hex"), registrations[0].handle);
      assert.equal(second.handle.toString("hex"), registrations[2].handle);
      assert.deepEqual(second.credential, expectedCredential(holder.publicKey));
      assert.deepEqual(
        election.replacement.credential,
        expectedCredential(item(enrollmentKeys, 3)),
      );
      assert(roll.second.publicKey.equals(holder.publicKey));
      await checkAssignments(election, roll);
      await assert.rejects(roll.second.bind(approved.code, second.handle), /external-device/);
      await assert.rejects(roll.second.sign(Buffer.of(1)), /external-device/);
      await assert.rejects(roll.second.enroll(approved, Buffer.of(1)), /external-device/);
      assert.equal(requests, 1);
      await roll.close();
      // Neither binding nor closing the host roll took ownership of this device.
      await holder.bind(approved.code, second.handle);
    } finally {
      await roll.close();
    }
  } finally {
    await slot.close();
  }
} finally {
  await holder.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

const signer = createTestSigner("row");
let contacted = false;
const forbidden: ExternalEnrollment = {
  publicKey: signer.publicKey,
  async enroll() {
    contacted = true;
    throw Error("unexpected-request");
  },
};
await assert.rejects(
  prepareTestRoll(freshTestProposal(), authorities, {
    ...forbidden,
    publicKey: Buffer.alloc(2048),
  }),
  /invalid-external-enrollment/,
);
const unclaimed = await prepareTestRoll(freshTestProposal(), authorities, forbidden);
try {
  await assert.rejects(
    unclaimed.enroll(unclaimed.scope, () => {
      throw Error("claim-refused");
    }),
    /claim-refused/,
  );
  assert.equal(contacted, false);
} finally {
  await unclaimed.close();
}

async function rejected(enroll: ExternalEnrollment["enroll"], expected: RegExp) {
  let calls = 0;
  const attempt = await prepareTestRoll(freshTestProposal(), authorities, {
    publicKey: signer.publicKey,
    enroll(...args) {
      calls++;
      return enroll(...args);
    },
  });
  try {
    await assert.rejects(
      attempt.enroll(attempt.scope, () => true),
      expected,
    );
    await assert.rejects(
      attempt.enroll(attempt.scope, () => true),
      /roll-unavailable/,
    );
    assert.equal(calls, 1);
  } finally {
    await attempt.close();
  }
}
// Even a real signature with the right key over another position is invalid.
await rejected(async (scope, _message, challenge, keys) => {
  const wrong = item(await prepareEnrollment(scope, challenge, keys), 0);
  return signer.sign("enrollment", wrong);
}, /enrollment.signature/);
await rejected(async () => Buffer.alloc(3405), /enrollment.signature/);
await rejected(async () => Buffer.alloc(3404), /invalid-wire/);
await rejected(async () => {
  throw Error("holder-offline");
}, /holder-offline/);
console.log(
  "The approved roster and external second voter survived issuance and replacement without a local signing fallback.",
);
