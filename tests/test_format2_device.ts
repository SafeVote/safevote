// Exercise genuine isolated rehearsal keys. Only public messages, public keys
// and completed signatures cross the channel or enter a Lean verifier.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { openTestDevice, type TestDevice } from "../remote/format2/device.ts";
import { prepareEnrollment, verifyEnrollment } from "../remote/format2/enrollment-proof.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { ask, request, type Signed } from "./sig/harness.ts";

// Talk to a separate child directly. A duplicated request number or wrong
// frame shape is a broken channel, never a request to restart with a new key.
async function malformed(frame: [number, string, Buffer] | [number, string, Buffer, string]) {
  const child = fork(new URL("../remote/format2/device-child.ts", import.meta.url), [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    execArgv: [],
    env: {},
    timeout: 10000,
  });
  let replies = 0;
  const done = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code));
  });
  child.on("message", () => {
    replies++;
    if (replies === 1) child.send(frame);
  });
  child.send([1, "open", Buffer.alloc(0)]);
  assert.equal(await done, 1);
  assert.equal(replies, 1);
}
await malformed([1, "open", Buffer.alloc(0)]);
await malformed([2, "enroll", Buffer.alloc(1), "extra"]);

function pack(value: Value) {
  const result = encode({ depth: 16, size: 1 << 20 }, value);
  assert(result.ok);
  return result.bytes;
}

const devices: TestDevice[] = [];
try {
  for (let n = 0; n < 4; n++) devices.push(await openTestDevice());
  const primary = item(devices, 0);
  const keys = devices.map((device) => device.publicKey);
  assert(keys.every((pk) => pk.length === 2049));
  assert.equal(new Set(keys.map((pk) => pk.toString("hex"))).size, 4);
  primary.publicKey.fill(0);
  assert.deepEqual(primary.publicKey, item(keys, 0));

  const challenge = randomBytes(32);
  const { review, code, pin, handle } = draftFixture();
  // Keep all other ballot fields identical when substituting the holder
  // or the device. The signed fixture itself belongs to an unrelated key.
  const parts = [["city", randomBytes(32)]];
  function statement(holder: Buffer, key: Buffer) {
    const credentialId = sha256(pack(["voter-hybrid", key, []]));
    const fields = [["public", holder], credentialId, 2n, 2n, "west", parts];
    return Buffer.concat([Buffer.from("sv2/id\0"), pack([code, "ballot-header", 1n, fields])]);
  }
  const input = statement(handle, primary.publicKey);
  const otherInput = statement(handle, item(keys, 1));
  const scope = code.toString("hex");
  const approved = {
    definition: pin.toString("hex"),
    roll: randomBytes(32).toString("hex"),
    code: scope,
  };
  const messages = await prepareEnrollment(approved, challenge, keys);
  const own = item(messages, 0);
  const invalid = /Invalid test signing input/;
  await assert.rejects(primary.sign(input), invalid);
  await assert.rejects(primary.bind(scope, handle), /device-refused/);
  await assert.rejects(primary.enroll(approved, item(messages, 1)), /device-refused/);
  await assert.rejects(primary.enroll(approved, input), /device-refused/);
  await assert.rejects(primary.enroll(approved, Buffer.alloc(8501)), /device-refused/);

  for (const field of ["definition", "roll", "code"]) {
    await assert.rejects(
      primary.enroll({ ...approved, [field]: "f".repeat(64) }, own),
      /device-refused/,
    );
    await assert.rejects(
      primary.enroll({ ...approved, [field]: "B".repeat(64) }, own),
      /device-refused/,
    );
  }

  // The request is captured before an asynchronous verifier reads it.
  const mutable = Buffer.from(own);
  const mutableScope = { ...approved };
  const pending = primary.enroll(mutableScope, mutable);
  mutableScope.code = "f".repeat(64);
  mutable.fill(0);
  await assert.rejects(primary.enroll(approved, own), /device-busy/);
  const signatures = [await pending];
  for (const [i, device] of devices.entries())
    if (i !== 0) signatures.push(await device.enroll(approved, item(messages, i)));
  await verifyEnrollment(approved, challenge, keys, signatures);
  await assert.rejects(primary.enroll(approved, own), /device-refused/);
  await assert.rejects(primary.sign(input), invalid);
  for (const malformedCode of ["", "f".repeat(63), "B".repeat(64), scope + "00"])
    await assert.rejects(primary.bind(malformedCode, handle), /device-refused/);

  // A different, well-formed election code cannot activate this key or
  // consume the binding to the checked enrollment.
  await assert.rejects(primary.bind(mutableScope.code, handle), /device-refused/);
  await assert.rejects(primary.sign(input), invalid);
  for (const size of [0, 31, 33])
    await assert.rejects(primary.bind(scope, Buffer.alloc(size)), /device-refused/);
  const mutableHandle = Buffer.from(handle);
  const binding = primary.bind(scope, mutableHandle);
  mutableHandle.fill(0xff);
  await binding;
  await assert.rejects(primary.bind(scope, mutableHandle), /device-refused/);
  await assert.rejects(primary.sign(statement(mutableHandle, primary.publicKey)), invalid);
  await assert.rejects(primary.sign(otherInput), invalid);
  await assert.rejects(primary.sign(review.subarray(36)), invalid);
  await assert.rejects(primary.bind(scope, handle), /device-refused/);
  await assert.rejects(primary.bind("f".repeat(64), handle), /device-refused/);
  await assert.rejects(primary.enroll(approved, own), /device-refused/);
  const foreign = Buffer.from(input);
  foreign.writeUInt8(foreign.readUInt8(10) ^ 1, 10);
  for (const bad of [foreign, own, review, Buffer.alloc(0), Buffer.alloc(1048577)])
    await assert.rejects(primary.sign(bad), invalid);

  const copied = Buffer.from(input);
  const signing = primary.sign(copied);
  copied.fill(0);
  await assert.rejects(primary.sign(input), /device-busy/);
  const ballot: Signed = {
    type: "composite:mldsa65-ecdsa-p384-sha512",
    pk: primary.publicKey,
    M: input,
    sig: await signing,
    ctx: Buffer.from("sv2/mldsa65-p384/ballot-header"),
  };
  const cases: Signed[] = [
    ballot,
    { ...ballot, pk: item(keys, 1) },
    { ...ballot, M: foreign },
    { ...ballot, ctx: Buffer.from("sv2/mldsa65-p384/test-enrollment") },
  ];
  assert.deepEqual(await ask(cases.map(request)), ["1", "0", "0", "0"]);

  // Closing in the same turn wins over every outstanding response.
  const interrupted = primary.sign(input);
  await Promise.all([
    primary.close(),
    primary.close(),
    assert.rejects(interrupted, /device-closed/),
  ]);
  await assert.rejects(primary.enroll(approved, own), /device-closed/);
  await assert.rejects(primary.bind(scope, handle), /device-closed/);
  await assert.rejects(primary.sign(input), /device-closed/);
  // Closing one child leaves the other devices independent.
  const other = item(devices, 1);
  await other.bind(scope, handle);
  await assert.rejects(other.sign(input), invalid);
  assert.equal((await other.sign(otherInput)).length, 3405);
} finally {
  await Promise.all(devices.map((device) => device.close()));
}
console.log("Four isolated test devices enrolled. Lean verified the scoped ballot signature.");
