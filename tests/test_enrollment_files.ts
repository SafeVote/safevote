// Only public bytes move between these two roles. The external voter's
// ephemeral signing device stays with the holder throughout the exchange.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestDevice } from "../remote/format2/device.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { prepareEnrollment, type EnrollmentScope } from "../remote/format2/enrollment-proof.ts";
import {
  answerEnrollment,
  enrollmentKey,
  externalEnrollment,
} from "../scripts/dev/enrollment-files.ts";
import { item } from "./helpers.ts";

function changed(bytes: Buffer) {
  const result = Buffer.from(bytes);
  result[0] = result.readUInt8(0) ^ 1;
  return result;
}
async function unexpected(): Promise<never> {
  throw Error("unexpected exchange");
}

const holder = await openTestDevice();
try {
  const key = enrollmentKey(holder);
  assert.deepEqual(key.bytes, holder.publicKey);
  assert.equal(key.bytes.length, 2049);
  assert.equal(key.digest, hash("sha256", holder.publicKey));
  for (const bad of [key.bytes.subarray(1), Buffer.alloc(2050)])
    assert.throws(() => externalEnrollment(bad, key.digest, unexpected), /invalid-wire/);
  assert.throws(
    () => externalEnrollment(changed(key.bytes), key.digest, unexpected),
    /enrollment.key/,
  );
  assert.throws(
    () => externalEnrollment(key.bytes, key.digest + "0", unexpected),
    /enrollment.key/,
  );

  let approved: EnrollmentScope | undefined;
  let claimed: Buffer | undefined;
  let exchanges = 0;
  const port = externalEnrollment(key.bytes, key.digest, async ({ bytes, digest }, scope) => {
    exchanges++;
    assert(approved && claimed);
    assert.deepEqual(scope, approved);
    assert.equal(bytes.length, 8228);
    assert.deepEqual(bytes.subarray(0, 32), claimed);
    const keys = Array.from({ length: 4 }, (_, i) =>
      bytes.subarray(32 + 2049 * i, 32 + 2049 * (i + 1)),
    );
    assert.deepEqual(item(keys, 2), holder.publicKey);
    const messages = await prepareEnrollment(approved, claimed, keys);
    const message = item(messages, 2);
    assert.equal(digest, hash("sha256", message));

    // Start the real transcript check, then withdraw approval before its
    // asynchronous reply. A correct request must not consume the key.
    let calls = 0;
    const during = new AbortController();
    const device = {
      publicKey: holder.publicKey,
      async enroll() {
        calls++;
        during.abort();
        return Buffer.alloc(3405);
      },
    };
    const before = new AbortController();
    const checking = answerEnrollment(device, approved, digest, bytes, before.signal);
    before.abort();
    await assert.rejects(checking, { name: "AbortError" });
    assert.equal(calls, 0);

    // Once a key call has started, a late reply must not become a proof.
    const issued = answerEnrollment(device, approved, digest, bytes, during.signal);
    await assert.rejects(issued, { name: "AbortError" });
    assert.equal(calls, 1);

    // Reconstruct with independent pins. No rejected file should even reach
    // the device, including a genuine transcript for a different key slot.
    const blocked = { publicKey: holder.publicKey, enroll: unexpected };
    for (const field of ["definition", "roll", "code"] as const) {
      const wrong = { ...approved, [field]: "00".repeat(32) };
      await assert.rejects(
        answerEnrollment(blocked, wrong, digest, bytes),
        /unverified-enrollment/,
      );
    }
    for (const wrong of [hash("sha256", bytes), hash("sha256", item(messages, 0)), digest + "\n"])
      await assert.rejects(
        answerEnrollment(blocked, approved, wrong, bytes),
        /unverified-enrollment/,
      );
    for (const bad of [bytes.subarray(1), Buffer.concat([bytes, Buffer.of(0)])])
      await assert.rejects(answerEnrollment(blocked, approved, digest, bad), /invalid-wire/);
    await assert.rejects(
      answerEnrollment(blocked, approved, digest, changed(bytes)),
      /unverified-enrollment/,
    );
    const [a, b, c, d] = keys;
    assert(a && b && c && d);
    await assert.rejects(
      answerEnrollment(blocked, approved, digest, Buffer.concat([claimed, b, a, c, d])),
      /unverified-enrollment/,
    );
    const permuted = [c, b, a, d];
    const other = await prepareEnrollment(approved, claimed, permuted);
    await assert.rejects(
      answerEnrollment(
        blocked,
        approved,
        hash("sha256", item(other, 0)),
        Buffer.concat([claimed, ...permuted]),
      ),
      /enrollment.key/,
    );
    await assert.rejects(
      answerEnrollment(blocked, approved, digest, Buffer.concat([claimed, a, a, c, d])),
      /credential.type/,
    );

    // Check the organizer's own callback arguments before releasing a request.
    const guard = externalEnrollment(holder.publicKey, key.digest, unexpected);
    await assert.rejects(
      guard.enroll(scope, item(messages, 0), claimed, keys),
      /unverified-enrollment/,
    );
    await assert.rejects(
      guard.enroll(scope, message, changed(claimed), keys),
      /unverified-enrollment/,
    );
    await assert.rejects(guard.enroll(scope, message, claimed, permuted), /enrollment.key/);
    await assert.rejects(guard.enroll(scope, message, claimed, keys.slice(1)), /invalid-wire/);
    for (const width of [3404, 3406]) {
      const faulty = {
        publicKey: holder.publicKey,
        async enroll() {
          return Buffer.alloc(width);
        },
      };
      await assert.rejects(answerEnrollment(faulty, approved, digest, bytes), /invalid-wire/);
    }
    const localScope = { ...approved };
    const localBytes = Buffer.from(bytes);
    const signing = answerEnrollment(holder, localScope, digest, localBytes);
    localScope.roll = "00".repeat(32);
    localBytes.fill(0);
    const reply = await signing;
    assert.equal(reply.length, 3437);
    assert.equal(reply.buffer.byteLength, reply.length);
    assert.equal(reply.toString("hex", 0, 32), digest);
    await assert.rejects(answerEnrollment(holder, approved, digest, bytes), /device-refused/);

    // A reply for another request is rejected before full signature replay.
    for (const bad of [reply.subarray(1), Buffer.concat([reply, Buffer.of(0)]), changed(reply)]) {
      const wrong = externalEnrollment(holder.publicKey, key.digest, async () => bad);
      await assert.rejects(
        wrong.enroll(scope, message, claimed, keys),
        bad.length === reply.length ? /unverified-enrollment/ : /invalid-wire/,
      );
    }
    return reply;
  });
  key.bytes.fill(0);
  port.publicKey.fill(0);
  assert.deepEqual(port.publicKey, holder.publicKey);
  assert.deepEqual(Reflect.ownKeys(port), ["publicKey", "enroll"]);
  const pending = await prepareTestRoll(freshTestProposal(), createTestAuthorities(), port);
  try {
    approved = { ...pending.scope };
    const roll = await pending.enroll(approved, (_pins, challenge) => {
      claimed = Buffer.from(challenge);
      challenge.fill(0);
      return true;
    });
    try {
      assert.equal(exchanges, 1);
      assert.deepEqual(roll.keys.scope, approved);
      assert.deepEqual(roll.second.publicKey, holder.publicKey);
      await assert.rejects(roll.second.sign(Buffer.of(0)), /external-device/);
    } finally {
      await roll.close();
    }
  } finally {
    await pending.close();
  }
} finally {
  await holder.close();
}
console.log("Enrollment files: independent pins, exact second-voter request and verified response");
