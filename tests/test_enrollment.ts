// An independent encoder checks the exact bytes the device is asked to sign.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createTestSigner } from "../remote/format2/signing.ts";
import {
  beginEnrollment,
  checkEnrollment,
  consumeEnrollment,
  prepareEnrollment,
  verifyEnrollment,
} from "../remote/format2/enrollment-proof.ts";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import { encode } from "./reference/cbor.ts";

const signers = Array.from({ length: 4 }, () => createTestSigner("row"));
const keys = signers.map((key) => key.publicKey);
const challenge = randomBytes(32);
const messages = await prepareEnrollment(challenge, keys);
function sign(inputs: readonly Buffer[]) {
  return signers.map((device, i) => device.sign("enrollment", item(inputs, i)));
}
for (const [slot, message] of messages.entries()) {
  const oracle = encode({ depth: 4, size: 8300 }, [
    "sv2/test-enrollment/v1",
    challenge,
    BigInt(slot),
    keys,
  ]);
  assert(oracle.ok && message.equals(oracle.bytes));
  await checkEnrollment(item(keys, slot), message);
}
const signatures = sign(messages);
await verifyEnrollment(challenge, keys, signatures);
await assert.rejects(verifyEnrollment(randomBytes(32), keys, signatures), /enrollment.signature/);
await assert.rejects(
  verifyEnrollment(challenge, keys.toReversed(), signatures),
  /enrollment.signature/,
);
await assert.rejects(
  verifyEnrollment(challenge, keys, signatures.toReversed()),
  /enrollment.signature/,
);
await assert.rejects(verifyEnrollment(challenge, keys, signatures.slice(1)), /invalid-wire/);
for (const offset of [0, 3309]) {
  const broken = signatures.map((value) => Buffer.from(value));
  const last = item(broken, 3);
  last.writeUInt8(last.readUInt8(offset) ^ 1, offset);
  await assert.rejects(verifyEnrollment(challenge, keys, broken), /enrollment.signature/);
}
for (const [start, end] of [
  [0, 1952],
  [1952, 2049],
] as const) {
  const duplicate = keys.map((key) => Buffer.from(key));
  item(duplicate, 0).copy(item(duplicate, 3), start, start, end);
  await assert.rejects(prepareEnrollment(challenge, duplicate), /credential.type/);
}
await assert.rejects(checkEnrollment(item(keys, 1), item(messages, 0)), /enrollment.key/);
await assert.rejects(
  checkEnrollment(item(keys, 0), Buffer.concat([item(messages, 0), Buffer.of(0)])),
  /invalid-wire/,
);
const wire = Buffer.concat([challenge, ...keys].map((k) => frame(k)));
for (const input of [wire.subarray(1), Buffer.concat([wire, Buffer.of(0)])]) {
  const result = spawnSync(".lake/build/bin/safevote", ["prepare-enrollment", "test"], { input });
  assert.equal(result.status, 1);
}
for (const op of ["prepare-enrollment", "check-enrollment", "verify-enrollment"]) {
  const live = spawnSync(".lake/build/bin/safevote", [op, "live"], { input: wire });
  assert.equal(live.status, 1);
  assert.equal(live.stdout.toString(), "refuse invalid-arguments\n");
}
const original = keys.map((k) => Buffer.from(k));
const pending = beginEnrollment(keys);
item(keys, 0).fill(0);
const attempt = await pending;
const proofs = sign(attempt.messages);
const finishing = attempt.complete(proofs);
item(proofs, 0).fill(0);
await assert.rejects(attempt.complete(proofs), /enrollment-used/);
const token = await finishing;
assert.throws(() => consumeEnrollment({ ...token }), /unverified-enrollment/);
assert.deepEqual(consumeEnrollment(token), original);
assert.throws(() => consumeEnrollment(token), /unverified-enrollment/);
const replay = await beginEnrollment(original);
await assert.rejects(replay.complete(sign(attempt.messages)), /enrollment.signature/);
await assert.rejects(replay.complete(sign(replay.messages)), /enrollment-used/);
console.log(
  "Lean enrollment matched all four transcripts, refused substituted proofs and consumed each host challenge once.",
);
