import assert from "node:assert/strict";
import { amendedReceiptResponse } from "../../clients/typescript/amended-receipt-response.ts";
import {
  receiptLookupResponse,
  admissionReceiptResponse,
} from "../../clients/typescript/receipt-lookup-response.ts";
import { receiptEvidence } from "./request.ts";
import { createSession, type Ports } from "./session.ts";
const pin = "a".repeat(64),
  code = "b".repeat(64),
  tracker = "c".repeat(64);
const ticket = Buffer.from(JSON.stringify({ pin, code, tracker, revision: 1 }));
const record = { id: "1", name: "record", size: 32 };
const receipt = { id: "2", name: "receipt", size: ticket.length };
const data = (status: string) =>
  Buffer.from(
    JSON.stringify({
      status,
      root: pin,
      size: 17,
      unchecked: ["one", "two"],
    }),
  );
let count = 0;
let verify: Ports["verify"] = async () => data("counted");
let read: Ports["read"] = async (file) => (file === record ? Buffer.alloc(32) : ticket);
const { state, send } = createSession({
  read: (...args) => read(...args),
  verify: (...args) => {
    count++;
    return verify(...args);
  },
});
await send({ type: "pin", value: pin });
await send({ type: "code", value: code });
const check = () => send({ type: "check" });
assert.equal((await check()).status, "invalidReceipt");
await send({ type: "receipt", file: receipt });
await send({ type: "record", file: { ...record, size: 16777217 } });
assert.equal((await check()).status, "invalidRecord");
await send({ type: "record", file: record });
assert.equal(count, 0);
assert.equal((await check()).status, "counted");
assert.deepEqual(state().unchecked, ["one", "two"]);
assert.deepEqual(state().finalHead, { root: pin, size: 17 });
verify = async () => data("mismatch");
assert.equal((await check()).status, "mismatch");
verify = async () => {
  throw Error("worker");
};
assert.equal((await check()).status, "unavailable");
assert.equal(state().tracker, "");
// Hold a stale result until after the user has changed the input.
const started = Promise.withResolvers<void>(),
  stale = Promise.withResolvers<Uint8Array>();
verify = async () => {
  started.resolve();
  return stale.promise;
};
const pending = check();
await started.promise;
await send({ type: "pin", value: code });
stale.resolve(data("counted"));
await pending;
assert.equal(state().status, "editing");
assert.equal(state().tracker, "");
await send({ type: "pin", value: pin });
const slow = Promise.withResolvers<Uint8Array>();
let aborted = false;
read = async (_, signal) => {
  signal.addEventListener("abort", () => {
    aborted = true;
  });
  return slow.promise;
};
const blocked = check();
await send({ type: "cancel" });
assert(aborted);
slow.resolve(ticket);
await blocked;
assert.equal(state().status, "cancelled");
assert.equal(count, 4);
// A later receipt keeps the public inputs. Verification must read the
// selected record again and match the new receipt against that new replay.
const otherTracker = "d".repeat(64);
const replacement = Buffer.from(JSON.stringify({ pin, code, tracker: otherTracker, revision: 2 }));
const later = { id: "3", name: "replacement.json", size: replacement.length };
const reads: string[] = [];
let version = 1;
const repeated = createSession({
  async read(file) {
    reads.push(file.id);
    if (file === record) return Buffer.alloc(record.size, version);
    return file === later ? replacement : ticket;
  },
  async verify(p, c, bytes) {
    assert.equal(Buffer.from(p).toString("hex"), pin);
    assert.equal(Buffer.from(c).toString("hex"), code);
    const packet = Buffer.from(bytes);
    assert.equal(packet.subarray(0, 32).toString("hex"), version === 1 ? tracker : otherTracker);
    assert.equal(packet.readUInt32BE(32), version);
    assert.deepEqual(packet.subarray(36), Buffer.alloc(record.size, version));
    reads.push("verify-" + String(version));
    return data(version === 1 ? "excluded" : "counted");
  },
});
const again = () => repeated.send({ type: "check" });
assert.equal((await again()).next, "pin");
await repeated.send({ type: "pin", value: pin });
assert.equal((await again()).next, "code");
await repeated.send({ type: "code", value: code });
await repeated.send({ type: "receipt", file: receipt });
assert.equal((await again()).next, "record");
await repeated.send({ type: "record", file: record });
const excluded = await again();
assert.equal(excluded.status, "excluded");
assert.equal(excluded.next, "receipt");
assert.equal(excluded.tracker, tracker);
const editing = await repeated.send({ type: "receipt", file: null });
assert.equal(editing.receipt, null);
assert.equal(editing.tracker, "");
assert.equal(editing.revision, 0);
assert.equal(editing.record, record);
assert.deepEqual(editing.unchecked, []);
assert.equal((await again()).status, "invalidReceipt");
version = 2;
await repeated.send({ type: "receipt", file: later });
const counted = await again();
assert.equal(counted.status, "counted");
assert.equal(counted.tracker, otherTracker);
assert.equal(counted.revision, 2);
assert.deepEqual(reads, ["2", "1", "verify-1", "3", "1", "verify-2"]);
assert.deepEqual(await repeated.send({ type: "reset" }), createSession({ read, verify }).state());

// A malformed or misplaced public worker result cannot stand in for the
// requested receipt decision, even when it contains a plausible status.
const outcome = { root: pin, size: 17, status: "selected", parts: ["city"], unchecked: ["other"] };
const reply = (value: unknown) => Buffer.from(JSON.stringify(value));
assert.deepEqual(amendedReceiptResponse(reply(outcome), 17), reply(outcome));
for (const bad of [
  { ...outcome, status: "counted" },
  { ...outcome, parts: [] },
  { ...outcome, status: "excluded" },
  { ...outcome, size: 16 },
  { ...outcome, unchecked: [null] },
  { ...outcome, tracker },
])
  assert.throws(() => amendedReceiptResponse(reply(bad), 17));
assert.throws(() => amendedReceiptResponse(Buffer.from("refuse"), 17));

const ordinary = { root: pin, size: 17, status: "counted", unchecked: ["demo"] };
for (const status of ["counted", "excluded", "missing", "mismatch"]) {
  const bytes = reply({ ...ordinary, status });
  assert.equal(receiptLookupResponse(bytes, 17, 0), bytes);
}
const admission = { root: pin, size: 16, status: "present" };
for (const status of ["present", "missing", "mismatch"]) {
  const bytes = reply({ ...admission, status });
  assert.equal(admissionReceiptResponse(bytes, 16, 0), bytes);
}
for (const bad of [
  { ...ordinary, status: "present" },
  { ...ordinary, tracker },
  { ...ordinary, root: 3 },
  { ...ordinary, unchecked: [null] },
  { ...ordinary, size: 16 },
  { ...ordinary, ballots: [] },
])
  assert.throws(() => receiptLookupResponse(reply(bad), 17));
for (const bad of [
  { ...admission, status: "counted" },
  { ...admission, unchecked: [] },
  { ...admission, size: 17 },
])
  assert.throws(() => admissionReceiptResponse(reply(bad), 16));
for (const validate of [receiptLookupResponse, admissionReceiptResponse]) {
  const refusal = Buffer.from("refuse lock.code");
  assert.equal(validate(refusal, -1, 1), refusal);
  assert.throws(() => validate(refusal, -1, 0));
}

for (const revision of [-1, 0, 1.5, 257]) {
  assert.throws(() => receiptEvidence(Buffer.alloc(1), { tracker, revision }));
}
assert.throws(() => receiptEvidence(Buffer.alloc(1), { tracker: "zz".repeat(32), revision: 1 }));

// Only an SVU1 header can authorize loading a record above the ordinary
// bound. File names are untrusted, and the complete read must match the check.
const ordinaryLimit = 16 * 1024 * 1024;
const openLimit = 82 * 1024 * 1024;
async function checkFormat(size: number, prefix: string, fullMagic: string, reportedSize = size) {
  const steps: string[] = [];
  const routes: string[] = [];
  let given: Uint8Array | undefined;
  const file = { id: "open", name: fullMagic === "SVU1" ? "misnamed.svt" : "misnamed.svu", size };
  const local = createSession({
    async read(loaded, signal, limit) {
      signal.throwIfAborted();
      if (loaded === receipt) return ticket;
      if (limit !== undefined) {
        assert.equal(limit, 4);
        steps.push("prefix");
        return Buffer.from(prefix);
      }
      steps.push("full");
      const content = Buffer.alloc(reportedSize);
      content.write(fullMagic);
      return content;
    },
    async verify(_pin, _code, request, _signal, amended) {
      routes.push(amended ? "amended" : "ordinary");
      given = request;
      return amended ? Buffer.from("refuse invalid-wire") : data("counted");
    },
    async verifyOpen(p, election, request, signal) {
      signal.throwIfAborted();
      assert.equal(Buffer.from(p).toString("hex"), pin);
      assert.equal(Buffer.from(election).toString("hex"), code);
      assert.equal(request.byteLength, reportedSize + 36);
      assert.equal(Buffer.from(request.subarray(0, 32)).toString("hex"), tracker);
      assert.equal(new DataView(request.buffer, request.byteOffset).getUint32(32), 1);
      assert.equal(Buffer.from(request.subarray(36, 40)).toString(), "SVU1");
      routes.push("open");
      given = request;
      return data("counted");
    },
  });
  await local.send({ type: "pin", value: pin });
  await local.send({ type: "code", value: code });
  await local.send({ type: "receipt", file: receipt });
  await local.send({ type: "record", file });
  const result = await local.send({ type: "check" });
  if (given) assert(given.subarray(0, 36).every((byte) => byte === 0));
  return { status: result.status, reads: steps, routes };
}
assert.deepEqual(await checkFormat(32, "", "SVU1"), {
  status: "counted",
  reads: ["full"],
  routes: ["open"],
});
assert.deepEqual(await checkFormat(32, "", "SVT1"), {
  status: "counted",
  reads: ["full"],
  routes: ["ordinary"],
});
assert.deepEqual(await checkFormat(32, "", "SVX1"), {
  status: "invalidRecord",
  reads: ["full"],
  routes: ["amended"],
});
assert.deepEqual(await checkFormat(openLimit, "SVU1", "SVU1"), {
  status: "counted",
  reads: ["prefix", "full"],
  routes: ["open"],
});
assert.deepEqual(await checkFormat(openLimit + 1, "SVU1", "SVU1"), {
  status: "invalidRecord",
  reads: [],
  routes: [],
});
for (const prefix of ["SVT1", "SVX1", "SVU2", "SVU", "SVU1x"]) {
  assert.deepEqual(await checkFormat(ordinaryLimit + 1, prefix, "SVU1"), {
    status: "invalidRecord",
    reads: ["prefix"],
    routes: [],
  });
}
for (const decoy of ["SVT1", "SVX1", "SVU2"]) {
  assert.deepEqual(await checkFormat(ordinaryLimit + 1, "SVU1", decoy), {
    status: "invalidRecord",
    reads: ["prefix", "full"],
    routes: [],
  });
}
assert.deepEqual(await checkFormat(ordinaryLimit + 1, "SVU1", "SVU1", 32), {
  status: "invalidRecord",
  reads: ["prefix", "full"],
  routes: [],
});

console.log(
  "Receipt checks passed for ordinary, amended and open records, including size limits, cancellation and fresh retries",
);
