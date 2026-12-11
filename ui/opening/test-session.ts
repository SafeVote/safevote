// Exercise the session with framing counts only. The browser test runs the
// signed fixture through Lean. No host file, network or verifier is needed here.
import assert from "node:assert/strict";
import { createSession, type OpeningReport, type Ports, type State } from "./session.ts";

const pin = "ab".repeat(32);
const code = "12".repeat(32);
const report: OpeningReport = {
  root: "ef".repeat(32),
  size: 10,
  threshold: 2,
  guardians: [2, 1],
  quorum: true,
  zeroReports: [{ position: 8, size: 7 }],
};
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
function frame(count: number) {
  const bytes = Buffer.alloc(52 + count * 4);
  bytes.write("SVO1");
  bytes.writeUInt32BE(count, 4);
  bytes.writeUInt32BE(40, 8);
  bytes.write("SVA1", 12);
  bytes.writeUInt32BE(report.size, 40);
  return bytes;
}
const file = { id: "1", name: "opening.svo", size: frame(3).length };
const changes: State[] = [];
let reads = 0,
  checks = 0;
let read: Ports["read"] = async () => frame(3);
let verify: Ports["verify"] = async () => encode(report);
const { send, state, subscribe } = createSession({
  read: (...args) => {
    reads++;
    return read(...args);
  },
  verify: (...args) => {
    checks++;
    return verify(...args);
  },
});
const initial = state();
const stop = subscribe((s) => {
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.equal(s.report !== null, s.status === "verified");
  assert.equal(s.reason !== "", s.status === "refused");
  changes.push(s);
});
const run = () => send({ type: "check" });
assert.equal(initial.mode, null);
assert.equal((await run()).status, "invalidMode");
await send({ type: "mode", value: "live" });
for (const value of ["", pin.slice(1), pin + "a", pin.toUpperCase(), "z".repeat(64)]) {
  await send({ type: "pin", value });
  await send({ type: "code", value: code });
  assert.equal((await run()).status, "invalid");
}
await send({ type: "pin", value: " " + pin + "\n" });
await send({ type: "code", value: "" });
assert.equal((await run()).status, "invalid");
await send({ type: "code", value: code });
assert.equal((await run()).status, "invalidRecord");
for (const size of [0, -1, 1.5, 16777217]) {
  await send({ type: "record", file: { ...file, size } });
  assert.equal((await run()).status, "invalidRecord");
}
assert.equal(reads, 0);
await send({ type: "record", file });
read = async () => frame(2);
assert.equal((await run()).status, "invalidRecord");
read = async () => {
  throw Error("file");
};
assert.equal((await run()).status, "unavailable");
assert.equal(checks, 0);

read = async (picked) => {
  assert.equal(picked, file);
  return frame(3);
};
verify = async (mode, p, c, record, signal) => {
  assert.equal(mode, "live");
  assert.deepEqual(p, new Uint8Array(32).fill(0xab));
  assert.deepEqual(c, new Uint8Array(32).fill(0x12));
  assert.deepEqual(record, frame(3));
  assert(!signal.aborted);
  record.fill(0); // The host can transfer or consume this buffer.
  return encode(report);
};
const success = await run();
assert.equal(success.status, "verified");
assert.deepEqual(success.report, report);
assert.deepEqual(
  changes.slice(-2).map((s) => s.status),
  ["checking", "verified"],
);
assert.equal(await send({ type: "cancel" }), success);
assert.equal((await send({ type: "mode", value: "test" })).report, null);
verify = async (mode) => {
  assert.equal(mode, "test");
  return Buffer.from("refuse log.root");
};
assert.equal((await run()).reason, "log.root");
for (const bad of [
  Buffer.from("refuse log.root\n"),
  Buffer.from("refuse arbitrary message"),
  Buffer.of(255),
  Buffer.alloc(8193),
  encode({ ...report, guardians: [1, 1] }),
  encode({ ...report, quorum: false }),
  encode({ ...report, size: 9 }),
  encode({ ...report, zeroReports: [] }),
  encode({ ...report, zeroReports: [{ position: 8, size: 9 }] }),
]) {
  verify = async () => bad;
  assert.equal((await run()).status, "unavailable");
}
verify = async () => {
  throw Error("worker");
};
assert.equal((await run()).status, "unavailable");

// A successful check can describe no guardians or fewer than the threshold.
for (const guardians of [[], [1]]) {
  const record = frame(guardians.length);
  await send({ type: "record", file: { ...file, size: record.length } });
  read = async () => record;
  const expected = { ...report, guardians, quorum: false, zeroReports: [] };
  verify = async () => encode(expected);
  assert.deepEqual((await run()).report, expected);
}

// A stalled file read cannot start a worker after cancellation. The pending
// send resolves without waiting for the host to honour the signal.
await send({ type: "record", file });
const stalled = Promise.withResolvers<Uint8Array>();
let aborted = false;
read = async (_, signal) => {
  signal.addEventListener("abort", () => {
    aborted = true;
  });
  return stalled.promise;
};
const before = checks;
const blocked = run();
const cancelled = await send({ type: "cancel" });
assert.equal(cancelled.status, "cancelled");
assert(aborted);
assert.equal(await blocked, cancelled);
stalled.resolve(frame(3));
await Promise.resolve();
assert.equal(checks, before);

read = async () => frame(3);
for (const intent of [
  { type: "pin", value: code },
  { type: "code", value: pin },
  { type: "mode", value: "live" },
  { type: "record", file: null },
  { type: "cancel" },
  { type: "reset" },
] as const) {
  const waiting = Promise.withResolvers<Uint8Array>();
  const started = Promise.withResolvers<AbortSignal>();
  verify = async (_mode, _pin, _code, _bytes, signal) => {
    started.resolve(signal);
    return waiting.promise;
  };
  const old = run();
  const signal = await started.promise;
  const count: number = checks;
  assert.equal((await run()).status, "checking");
  assert.equal(checks, count);
  const changed = await send(intent);
  assert(signal.aborted);
  assert.equal(await old, changed);
  assert.equal(changed.report, null);
  if (intent.type === "reset") assert.deepEqual(changed, initial);
  await send({ type: "mode", value: "test" });
  await send({ type: "pin", value: pin });
  await send({ type: "code", value: code });
  await send({ type: "record", file });
  verify = async () => Buffer.from("refuse lock.code");
  const newer = await run();
  assert.equal(newer.reason, "lock.code");
  if (intent.type === "reset") waiting.reject(Error("stale worker"));
  else waiting.resolve(encode(report));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(state(), newer);
}
stop();
const count = changes.length;
assert.deepEqual(await send({ type: "reset" }), initial);
assert.equal(changes.length, count);
console.log(
  "Opening session checked explicit mode and pins, report bounds, cancellation and stale workers.",
);
