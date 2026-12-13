import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { repairPorts } from "../remote/format2/repair-ports.ts";
import type { ElectionService } from "../remote/format2/service.ts";

const expected = { size: 7, root: "0".repeat(64) };
const bytes = Buffer.from("test submission");
const response = {
  position: 7,
  root: expected.root,
  tracker: "1".repeat(64),
  revision: 1,
  history: bytes,
};
function unused(): never {
  throw Error("unexpected signer call");
}
const operators = { voting: unused, canvass: unused, count: unused, witness: unused };
const suspended = { message: "release-suspended" };
const calls: string[] = [];
const castReply = Promise.withResolvers<typeof response>();
const recoveryReply = Promise.withResolvers<undefined>();
let enteringCast = () => {};
const underlying: ElectionService = {
  voter: {
    async head() {
      calls.push("head");
      return { ...expected, history: bytes };
    },
    cast(h, ballot) {
      assert.equal(h, expected);
      assert.equal(ballot, bytes);
      calls.push("cast");
      enteringCast();
      return castReply.promise;
    },
  },
  registrar: {
    replace(h, body, credential) {
      assert.equal(h, expected);
      assert.equal(body, bytes);
      assert.equal(credential, bytes);
      calls.push("replace");
      throw Error("synchronous service failure");
    },
  },
  operator: {
    async finish(h, signers, guardians) {
      assert.equal(h, expected);
      assert.equal(signers, operators);
      assert.equal(guardians, "rehearsal");
      calls.push("finish");
      return { closed: bytes, tally: bytes };
    },
  },
  recovery: {
    resume() {
      calls.push("resume");
      return recoveryReply.promise;
    },
  },
};

let active = false;
const binding = repairPorts(underlying, () => active);
const { voter, registrar, operator, recovery } = binding.service;
for (const port of [binding, binding.service, voter, registrar, operator, recovery]) {
  assert(Object.isFrozen(port));
}
const { head, cast } = voter;
const { replace } = registrar;
const { finish } = operator;
const { resume } = recovery;
const all = [
  head,
  () => cast(expected, bytes),
  () => replace(expected, bytes, bytes),
  () => finish(expected, operators, "rehearsal"),
  resume,
];
for (const invoke of all) await assert.rejects(invoke(), suspended);
assert.deepEqual(calls, []);

active = true;
assert.deepEqual(await head(), { ...expected, history: bytes });
active = false;
for (const invoke of all) await assert.rejects(invoke(), suspended);
assert.deepEqual(calls, ["head"]);
active = true;
await assert.rejects(replace(expected, bytes, bytes), { message: "synchronous service failure" });
assert.deepEqual(await finish(expected, operators, "rehearsal"), { closed: bytes, tally: bytes });
const pendingRecovery = resume();
const rejected = assert.rejects(pendingRecovery, { message: "asynchronous service failure" });
let stopped = false;
enteringCast = () => {
  void binding.drain().then(() => {
    stopped = true;
    return stopped;
  });
};
const delayedHead = Promise.resolve().then(head);
const pendingCast = cast(expected, bytes);
const secondDrain = binding.drain();
await assert.rejects(delayedHead, suspended);
for (const invoke of all) await assert.rejects(invoke(), suspended);
const dispatched = ["head", "replace", "finish", "resume", "cast"];
assert.deepEqual(calls, dispatched);
await setImmediate();
assert.equal(stopped, false);
recoveryReply.reject(Error("asynchronous service failure"));
await rejected;
await setImmediate();
assert.equal(stopped, false, "the cast retired the binding before returning its promise");
castReply.resolve(response);
assert.equal(await pendingCast, response);
await secondDrain;
assert.equal(stopped, true);
for (const invoke of all) await assert.rejects(invoke(), suspended);
assert.deepEqual(calls, dispatched);

let retireDuringCheck = () => {};
const reentrant = repairPorts(underlying, () => {
  retireDuringCheck();
  return true;
});
retireDuringCheck = () => {
  void reentrant.drain();
};
await assert.rejects(reentrant.service.voter.head(), suspended);
await reentrant.drain();
const unreadable = repairPorts(underlying, () => {
  throw Error("journal unavailable");
});
await assert.rejects(unreadable.service.recovery.resume(), suspended);
assert.deepEqual(calls, dispatched);
console.log(
  "All five release-bound operations refused suspended calls and drained in-flight work.",
);
