// Keep the transport scripted while the native verifier checks the actual enrollment
// transcript and the witnessed key-to-handle assignment.
import assert from "node:assert/strict";
import { hash, randomBytes } from "node:crypto";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import type { TestDevice } from "../remote/format2/device.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import {
  beginEnrollment,
  checkEnrollment,
  prepareEnrollment,
  verifyEnrollmentPart,
} from "../remote/format2/enrollment-proof.ts";
import { enrollmentScope, provisionTestElection } from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import type { HolderChannel } from "../scripts/dev/holder-channel.ts";
import { activateHolder } from "../scripts/dev/holder-delivery.ts";
import { item } from "./helpers.ts";

const signers = Array.from({ length: 4 }, () => createTestSigner("row"));
const keys = signers.map((signer) => signer.publicKey);
const holder = item(signers, 2);
const proposal = freshTestProposal();
const authorities = createTestAuthorities();
const scope = await enrollmentScope(proposal, authorities, keys);
const issued = await beginEnrollment(scope, keys, () => true);
const roll = await issued.complete(
  signers.map((signer, slot) => signer.sign("enrollment", item(issued.messages, slot))),
);
const election = await provisionTestElection(roll, authorities, proposal);
const { second, primary, history } = election;
function assignment(account: typeof second) {
  return privateAssignment(election.pins, account.handle, {
    history,
    credential: account.credential,
  });
}
const original = assignment(second);
const reissuedFile = assignment(second);
const wrongAccount = assignment(primary);
const challenge = randomBytes(32);
const messages = await prepareEnrollment(scope, challenge, keys);
const exact = item(messages, 2);
const digest = (bytes: Uint8Array) => Buffer.from(hash("sha256", bytes, "hex"), "hex");
const exactDigest = digest(exact);
function request(ordered: Buffer[], expected: Buffer) {
  return Buffer.concat([
    ...[scope.definition, scope.roll, scope.code].map((s) => Buffer.from(s, "hex")),
    expected,
    challenge,
    ...ordered,
  ]);
}
const valid = request(keys, exactDigest);
const requestBytes = 4 * 32 + 32 + 4 * 2049;
const limits = [requestBytes, 32, 46 * 1024 * 1024];
function scripted(frames: readonly Buffer[], firstSend?: Promise<void>) {
  const sent: Buffer[] = [];
  const received: Buffer[] = [];
  const channel: HolderChannel = {
    async receive(limit) {
      assert.equal(limit, item(limits, received.length));
      const bytes = Buffer.from(item(frames, received.length));
      assert(bytes.length <= limit);
      received.push(bytes);
      return bytes;
    },
    async send(bytes) {
      sent.push(Buffer.from(bytes));
      if (sent.length === 1) await firstSend;
    },
    close() {
      assert.fail("caller owns channel lifetime");
    },
  };
  return { channel, sent, received };
}

type Consent = "approve" | "decline-enroll" | "abort-enroll" | "decline-bind" | "abort-bind";
function attempt(frames: Buffer[], permission: Consent = "approve", firstSend?: Promise<void>) {
  const { channel, sent, received } = scripted(frames, firstSend);
  const events: string[] = [];
  const controller = new AbortController();
  const device: TestDevice = {
    publicKey: holder.publicKey,
    async enroll(pins, message) {
      events.push("sign");
      assert.deepEqual(pins, scope);
      assert.deepEqual(Buffer.from(message), exact);
      await checkEnrollment(scope, holder.publicKey, message);
      return holder.sign("enrollment", message);
    },
    async bind(code, handle) {
      events.push("bind");
      assert.equal(code, scope.code);
      assert.deepEqual(Buffer.from(handle), second.handle);
    },
    async sign() {
      assert.fail("ballot signing during enrollment");
    },
    async close() {
      assert.fail("caller owns device lifetime");
    },
  };
  const consent = {
    async enroll(pins: typeof scope, approved: string) {
      events.push("approve-enroll");
      assert.deepEqual(pins, scope);
      assert.equal(approved, exactDigest.toString("hex"));
      if (permission === "abort-enroll") controller.abort();
      return permission !== "decline-enroll";
    },
    async bind(handle: string, approved: string) {
      events.push("approve-bind");
      assert.equal(handle, second.handle.toString("hex"));
      assert.equal(approved, digest(original).toString("hex"));
      if (permission === "abort-bind") controller.abort();
      return permission !== "decline-bind";
    },
  };
  const run = (signal = controller.signal) => activateHolder(channel, device, consent, signal);
  async function reuse() {
    const snapshot = [events.length, sent.length, received.length];
    await assert.rejects(run(new AbortController().signal), { message: "enrollment-used" });
    assert.deepEqual([events.length, sent.length, received.length], snapshot);
  }
  return { run, reuse, events, sent, received, controller };
}

// These are honest native transcripts, including the one for a holder moved to slot 0.
const moved = [holder.publicKey, item(keys, 1), item(keys, 0), item(keys, 3)];
const movedMessage = item(await prepareEnrollment(scope, challenge, moved), 0);
await checkEnrollment(scope, holder.publicKey, movedMessage);
for (const [frame, reason] of [
  [request(keys, digest(item(messages, 0))), "unverified-enrollment"],
  [request(moved, digest(movedMessage)), "enrollment.key"],
] as const) {
  const a = attempt([frame]);
  await assert.rejects(a.run(), { message: reason });
  assert.deepEqual(a.events, []);
  assert.deepEqual(a.sent, [holder.publicKey]);
  assert.equal(a.received.length, 1);
  await a.reuse();
}

const cancelled = attempt([]);
cancelled.controller.abort();
await assert.rejects(cancelled.run(), { name: "AbortError" });
assert.deepEqual([cancelled.sent, cancelled.received, cancelled.events], [[], [], []]);
for (const permission of ["decline-enroll", "abort-enroll"] as const) {
  const a = attempt([valid], permission);
  await assert.rejects(
    a.run(),
    permission === "decline-enroll" ? { message: "declined" } : { name: "AbortError" },
  );
  assert.deepEqual(a.events, ["approve-enroll"]);
  assert.deepEqual(a.sent, [holder.publicKey]);
  await a.reuse();
}

const approvedDigest = digest(original);
assert(!digest(reissuedFile).equals(approvedDigest));
for (const [expected, file, reason] of [
  // Both files name exactly the same election, handle and enrolled key.
  [approvedDigest, reissuedFile, "assignment-mismatch"],
  // The file digest matches, but Lean finds another handle's credential.
  [digest(wrongAccount), wrongAccount, "ballot.credential"],
] as const) {
  const a = attempt([valid, expected, file]);
  await assert.rejects(a.run(), { message: reason });
  assert.deepEqual(a.events, ["approve-enroll", "sign"]);
  assert.equal(a.sent.length, 2);
  const proof = item(a.sent, 1);
  assert.deepEqual(proof.subarray(0, 32), exactDigest);
  await verifyEnrollmentPart(scope, holder.publicKey, exact, proof.subarray(32));
  assert(item(a.received, 2).every((byte) => byte === 0));
  await a.reuse();
}

for (const permission of ["decline-bind", "abort-bind", "approve"] as const) {
  const gate = Promise.withResolvers<void>();
  const a = attempt([valid, approvedDigest, original], permission, gate.promise);
  const result = a.run();
  await a.reuse(); // The first call has sent its public key and is waiting for delivery.
  gate.resolve();
  if (permission === "approve") {
    const bound = await result;
    assert.equal(bound.expected, approvedDigest.toString("hex"));
    assert.deepEqual(Buffer.from(await bound.file.arrayBuffer()), original);
    assert.deepEqual(a.events, ["approve-enroll", "sign", "approve-bind", "bind"]);
    assert.deepEqual(item(a.sent, 2), approvedDigest);
  } else {
    await assert.rejects(
      result,
      permission === "decline-bind" ? { message: "declined" } : { name: "AbortError" },
    );
    assert.deepEqual(a.events, ["approve-enroll", "sign", "approve-bind"]);
    assert.equal(a.sent.length, 2);
  }
  await a.reuse();
}
console.log(
  "Verified paired activation decisions, slot and transcript binding, assignment digest, and single use.",
);
