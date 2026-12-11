import assert from "node:assert/strict";
import { amendedReceiptResponse } from "../../clients/typescript/amended-receipt-response.ts";
import { createSession, type Ports } from "./session.ts";
const pin = "a".repeat(64),
  code = "b".repeat(64),
  tracker = "c".repeat(64);
const ticket = Buffer.from(JSON.stringify({ pin, code, tracker, revision: 1 }));
const record = { id: "1", name: "record", size: 32 };
const receipt = { id: "2", name: "receipt", size: ticket.length };
const row = { tracker, revision: 1, counted: true };
const data = (ballots: unknown[]) =>
  Buffer.from(
    JSON.stringify({
      ballots,
      votingUnknown: ["one"],
      canvassUnknown: [],
      contests: [{ unknown: ["two", "one"] }],
    }),
  );
let count = 0;
let verify: Ports["verify"] = async () => data([row]);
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
verify = async () => data([row, row]);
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
stale.resolve(data([row]));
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
    reads.push("verify-" + String(bytes[0]));
    return data([
      { ...row, counted: false },
      { tracker: otherTracker, revision: 2, counted: bytes[0] === 2 },
    ]);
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

console.log(
  "Receipt limits, ambiguity, cancellation, stale replies and fresh replacement checks passed",
);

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
