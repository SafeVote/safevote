// A separately owned device occupies only slot 2. The organizer is given
// public bytes and a possession-proof exchange, never its ballot signer.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestDevice } from "../remote/format2/device.ts";
import {
  freshTestProposal,
  prepareTestRoll,
  type ExternalEnrollment,
} from "../remote/format2/enrollment.ts";
import { prepareEnrollment } from "../remote/format2/enrollment-proof.ts";
import { createProposalSlot } from "../remote/format2/proposal.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { bindProposal } from "../remote/organizer/proposal.ts";
import { item } from "./helpers.ts";
import { encode } from "./reference/cbor.ts";

const authorities = createTestAuthorities();
const issuer = "https://organizer.example";
const owner = randomBytes(32).toString("base64url");
const id = "second";
const dir = mkdtempSync(join(tmpdir(), "sv-external-enrollment-"));
const store = openApprovalStore(join(dir, "approvals.sqlite"));
const holder = await openTestDevice();
try {
  let issued: Buffer | undefined;
  let requests = 0;
  const publicKey = holder.publicKey;
  const external: ExternalEnrollment = {
    publicKey,
    async enroll(scope, message, challenge, keys) {
      requests++;
      assert(issued?.equals(challenge));
      assert.equal(keys.length, 4);
      assert(holder.publicKey.equals(item(keys, 2)));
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
  const slot = createProposalSlot(issuer, owner, authorities, external);
  try {
    const portal = bindProposal(slot, store, id, issuer, owner);
    const port = portal.propose(issuer, owner);
    assert(port);
    const proposal = port.propose({
      title: "Library",
      question: "Open on Sundays?",
      styles: ["west", "west", "east"],
    });
    publicKey.fill(0);
    assert(await proposal);
    assert.equal(requests, 0);
    const pending = slot.pending();
    const review = portal.review(issuer, owner);
    assert(pending && review);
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
      await verifyHead(election.pins, election.history);
      await roll.bind(election.pins.election);
      const second = election.second;
      assert(second.handle.equals(item(pending.proposal.registrations, 2).handle));
      const credential = encode({ depth: 16, size: 1 << 20 }, [
        "voter-hybrid",
        holder.publicKey,
        [],
      ]);
      assert(credential.ok && second.credential.equals(credential.bytes));
      assert(roll.second.publicKey.equals(holder.publicKey));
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
  "External second voter enrolled under the approved pins without a local signing fallback.",
);
