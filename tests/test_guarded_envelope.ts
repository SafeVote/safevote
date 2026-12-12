// Exercise the three restart modes with the same synthetic device, assignment and unlock key.
import assert from "node:assert/strict";
import { createDecipheriv, generateKeyPairSync, hash, randomBytes } from "node:crypto";
import { generateTestKey, testPublicKey } from "../remote/format2/checkpoint.ts";
import { sealDevice, unsealDevice } from "../remote/format2/device-envelope.ts";

function reviewerKey(): Buffer {
  const key = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
  assert.equal(key.crv, "Ed25519");
  assert(key.x);
  return Buffer.from(key.x, "base64url");
}
const pair = generateTestKey();
const publicKey = testPublicKey(pair);
const scope = {
  definition: hash("sha256", "definition"),
  roll: hash("sha256", "roll"),
  code: hash("sha256", "code"),
};
const handle = randomBytes(32);
const assignment = hash("sha256", "assignment");
const unlock = randomBytes(32);
const checkpoint = randomBytes(32);
const reviewer = reviewerKey();
const other = reviewerKey();
const refused = { message: "device-envelope" };

function seal(checkpointId?: Buffer, reviewerPin?: Buffer): Buffer {
  return sealDevice(pair, scope, handle, assignment, unlock, checkpointId, reviewerPin);
}
function open(bytes: Buffer, checkpointId?: Buffer, reviewerPin?: Buffer) {
  return unsealDevice(bytes, assignment, unlock, checkpointId, reviewerPin);
}
function auth(bytes: Buffer, aad: Buffer) {
  assert.equal(bytes.toString("ascii", 0, 4), "SVE1");
  const decipher = createDecipheriv("aes-256-gcm", unlock, bytes.subarray(4, 16));
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(-16));
  const plaintext = decipher.update(bytes.subarray(16, -16));
  try {
    assert.equal(decipher.final().length, 0);
    assert.deepEqual(plaintext.subarray(96, 128), handle);
  } finally {
    plaintext.fill(0);
  }
}

try {
  const plain = seal();
  const checkpointed = seal(checkpoint);
  const guarded = seal(checkpoint, reviewer);
  for (const restored of [
    open(plain),
    open(checkpointed, checkpoint),
    open(guarded, checkpoint, reviewer),
  ]) {
    assert.deepEqual(restored.scope, scope);
    assert.deepEqual(restored.handle, handle);
    assert.deepEqual(testPublicKey(restored.pair), publicKey);
    restored.handle.fill(0);
  }

  // Check the existing AAD bytes independently, and pin the new reviewer domain and field order.
  const base = Buffer.from(assignment, "hex");
  const legacy = Buffer.concat([Buffer.from("safevote-test-device-v1\0SVE1"), base]);
  auth(plain, legacy);
  auth(checkpointed, Buffer.concat([legacy, checkpoint]));
  auth(
    guarded,
    Buffer.concat([
      Buffer.from("safevote-test-device-reviewed-v1\0SVE1"),
      base,
      checkpoint,
      reviewer,
    ]),
  );
  assert.throws(() => auth(guarded, Buffer.concat([legacy, checkpoint, reviewer])));

  assert.throws(() => open(guarded), refused);
  assert.throws(() => open(guarded, checkpoint), refused);
  assert.throws(() => open(guarded, reviewer), refused);
  assert.throws(() => open(guarded, undefined, reviewer), refused);
  assert.throws(() => seal(undefined, reviewer), refused);
  assert.throws(() => open(guarded, reviewer, checkpoint), refused);
  assert.throws(() => open(guarded, checkpoint, other), refused);
  assert.throws(() => open(guarded, randomBytes(32), reviewer), refused);
  assert.throws(() => open(guarded.subarray(0, -1), checkpoint, reviewer), refused);
  for (const pin of [
    Buffer.alloc(0),
    reviewer.subarray(0, 31),
    Buffer.concat([reviewer, Buffer.of(0)]),
  ]) {
    assert.throws(() => seal(checkpoint, pin), refused);
    assert.throws(() => open(guarded, checkpoint, pin), refused);
    assert.throws(() => open(guarded, pin, reviewer), refused);
  }
  assert.throws(() => open(plain, checkpoint, reviewer), refused);
  assert.throws(() => open(checkpointed, checkpoint, reviewer), refused);
  // A regular checkpoint with an ID derived from both fields cannot stand in for a guarded envelope.
  const combined = Buffer.from(hash("sha256", Buffer.concat([checkpoint, reviewer])), "hex");
  assert.throws(() => open(guarded, combined), refused);
  assert.throws(() => open(seal(combined), checkpoint, reviewer), refused);
} finally {
  unlock.fill(0);
}
console.log(
  "Verified reviewer-bound envelopes, legacy AAD, and refusal of restart-mode and pin substitutions.",
);
