// An independent encoder checks the exact bytes the device is asked to sign.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createTestSigner } from "../remote/format2/signing.ts";
import {
  type EnrollmentScope,
  beginEnrollment,
  checkEnrollment,
  consumeEnrollment,
  prepareEnrollment,
  verifyEnrollment,
  verifyEnrollmentPart,
} from "../remote/format2/enrollment-proof.ts";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import { encode } from "./reference/cbor.ts";
import { checkSigningInput } from "./signing-input.ts";

const signers = Array.from({ length: 4 }, () => createTestSigner("row"));
const keys = signers.map((key) => key.publicKey);
const scope: EnrollmentScope = {
  definition: "ab".repeat(32),
  roll: "cd".repeat(32),
  code: "ef".repeat(32),
};
const fields = ["definition", "roll", "code"] as const;
const digests = fields.map((field) => Buffer.from(scope[field], "hex"));
const challenge = randomBytes(32);
const messages = await prepareEnrollment(scope, challenge, keys);
function sign(inputs: readonly Buffer[]) {
  return signers.map((device, i) => device.sign("enrollment", item(inputs, i)));
}
function transcript(slot: number, roster: readonly Buffer[]): Uint8Array {
  const oracle = encode({ depth: 4, size: 8500 }, [
    "sv2/test-enrollment/v2",
    ...digests,
    challenge,
    BigInt(slot),
    roster,
  ]);
  assert(oracle.ok);
  return oracle.bytes;
}
for (const [slot, message] of messages.entries()) {
  assert(message.equals(transcript(slot, keys)));
  checkSigningInput("row", "enrollment", "-", message, {
    context: "sv2/mldsa65-p384/test-enrollment",
  });
  await checkEnrollment(scope, item(keys, slot), message);
}
const first = item(messages, 0);
const refusal = "refuse signing.input";
checkSigningInput("row", "ballot-header", scope.code, first, refusal);
checkSigningInput("row", "enrollment", scope.code, first, refusal);
for (const malformed of [
  Buffer.concat([first, Buffer.of(0)]),
  Buffer.alloc(8501),
  transcript(4, keys),
  transcript(0, keys.slice(0, 3)),
  transcript(0, keys.with(3, item(keys, 0))),
  transcript(0, keys.with(3, item(keys, 3).subarray(1))),
])
  checkSigningInput("row", "enrollment", "-", malformed, refusal);
const legacy = encode({ depth: 4, size: 8500 }, ["sv2/test-enrollment/v1", challenge, 0n, keys]);
assert(legacy.ok);
await assert.rejects(checkEnrollment(scope, item(keys, 0), legacy.bytes), /invalid-wire/);
const signatures = sign(messages);
await verifyEnrollment(scope, challenge, keys, signatures);
for (const [index, signature] of signatures.entries())
  await verifyEnrollmentPart(scope, item(keys, index), item(messages, index), signature);
await assert.rejects(
  verifyEnrollmentPart(scope, item(keys, 1), first, item(signatures, 0)),
  /enrollment.key/,
);
await assert.rejects(
  verifyEnrollmentPart(scope, item(keys, 0), first, item(signatures, 1)),
  /enrollment.signature/,
);
await assert.rejects(
  verifyEnrollment(scope, randomBytes(32), keys, signatures),
  /enrollment.signature/,
);
await assert.rejects(
  verifyEnrollment(scope, challenge, keys.toReversed(), signatures),
  /enrollment.signature/,
);
await assert.rejects(
  verifyEnrollment(scope, challenge, keys, signatures.toReversed()),
  /enrollment.signature/,
);
await assert.rejects(verifyEnrollment(scope, challenge, keys, signatures.slice(1)), /invalid-wire/);
for (const offset of [0, 3309]) {
  const broken = signatures.map((value) => Buffer.from(value));
  const last = item(broken, 3);
  last.writeUInt8(last.readUInt8(offset) ^ 1, offset);
  await assert.rejects(verifyEnrollment(scope, challenge, keys, broken), /enrollment.signature/);
}
for (const [start, end] of [
  [0, 1952],
  [1952, 2049],
] as const) {
  const duplicate = keys.map((key) => Buffer.from(key));
  item(duplicate, 0).copy(item(duplicate, 3), start, start, end);
  await assert.rejects(prepareEnrollment(scope, challenge, duplicate), /credential.type/);
}
await assert.rejects(checkEnrollment(scope, item(keys, 1), item(messages, 0)), /enrollment.key/);
await assert.rejects(
  checkEnrollment(scope, item(keys, 0), Buffer.concat([item(messages, 0), Buffer.of(0)])),
  /invalid-wire/,
);
await assert.rejects(checkEnrollment(scope, item(keys, 0), Buffer.alloc(8501)), /limits\.exceeded/);
// Every field has an independent device check, signature binding and one-use
// receipt check. A failed setup cannot redeem the receipt under its old scope.
for (const field of fields) {
  const changed = { ...scope, [field]: "00".repeat(32) };
  await assert.rejects(
    checkEnrollment(changed, item(keys, 0), item(messages, 0)),
    /enrollment\.pins/,
  );
  await assert.rejects(
    verifyEnrollment(changed, challenge, keys, signatures),
    /enrollment\.signature/,
  );
  const enrollment = await beginEnrollment(scope, keys, () => true);
  const accepted = await enrollment.complete(sign(enrollment.messages));
  assert.throws(() => consumeEnrollment(changed, accepted), /unverified-enrollment/);
  assert.throws(() => consumeEnrollment(scope, accepted), /unverified-enrollment/);
  for (const bad of [
    "",
    "a".repeat(63),
    "a".repeat(65),
    "g".repeat(64),
    scope[field].toUpperCase(),
  ]) {
    const malformed = { ...scope, [field]: bad };
    await assert.rejects(prepareEnrollment(malformed, challenge, keys), /invalid-wire/);
    await assert.rejects(
      checkEnrollment(malformed, item(keys, 0), item(messages, 0)),
      /invalid-wire/,
    );
    await assert.rejects(verifyEnrollment(malformed, challenge, keys, signatures), /invalid-wire/);
    await assert.rejects(
      beginEnrollment(malformed, keys, () => true),
      /invalid-wire/,
    );
  }
}
for (const [op, args] of [
  ["prepare-enrollment", [challenge, ...keys]],
  ["check-enrollment", [item(keys, 0), item(messages, 0)]],
  ["verify-enrollment-part", [item(keys, 0), first, item(signatures, 0)]],
  ["verify-enrollment", [challenge, ...keys, ...signatures]],
] as const) {
  const packet = (prefix: readonly Buffer[]) =>
    Buffer.concat([...prefix, ...args].map((k) => frame(k)));
  const wire = packet(digests);
  for (const input of [
    packet([]),
    ...digests.map((value, index) => packet(digests.with(index, value.subarray(1)))),
    Buffer.concat([wire, Buffer.of(0)]),
  ]) {
    const result = spawnSync(".lake/build/bin/safevote", [op, "test"], { input });
    assert.equal(result.status, 1);
    assert.match(result.stdout.toString(), /^refuse /);
  }
  const live = spawnSync(".lake/build/bin/safevote", [op, "live"], { input: wire });
  assert.equal(live.status, 1);
  assert.equal(live.stdout.toString(), "refuse invalid-arguments\n");
}
const original = keys.map((k) => Buffer.from(k));
const mutable = { ...scope };
const claims: Buffer[] = [];
const pending = beginEnrollment(mutable, keys, (approved, draw) => {
  assert.deepEqual(approved, scope);
  claims.push(Buffer.from(draw));
  draw.fill(0);
  return true;
});
mutable.roll = "00".repeat(32);
item(keys, 0).fill(0);
const attempt = await pending;
assert.equal(claims.length, 1);
assert.deepEqual(attempt.messages, await prepareEnrollment(scope, item(claims, 0), original));
const proofs = sign(attempt.messages);
const finishing = attempt.complete(proofs);
item(proofs, 0).fill(0);
await assert.rejects(attempt.complete(proofs), /enrollment-used/);
const token = await finishing;
assert.throws(() => consumeEnrollment(scope, { ...token }), /unverified-enrollment/);
assert.deepEqual(consumeEnrollment(scope, token).keys, original);
assert.throws(() => consumeEnrollment(scope, token), /unverified-enrollment/);
const replay = await beginEnrollment(scope, original, () => true);
await assert.rejects(replay.complete(sign(attempt.messages)), /enrollment.signature/);
await assert.rejects(replay.complete(sign(replay.messages)), /enrollment-used/);
console.log(
  "Lean enrollment matched all four scoped transcripts, refused substituted pins and proofs, and consumed each receipt once.",
);
