import assert from "node:assert/strict";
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
console.log(
  "Receipt limits, ambiguous trackers, unchecked signatures, unavailable verifier and stale results checked",
);
