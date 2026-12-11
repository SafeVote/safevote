// Exercise the session without a browser, files or a verifier. The fixture
// headers carry framing counts only. The browser suite replays signed packets.
import assert from "node:assert/strict";
import { sourceOverhead } from "../../clients/typescript/review-response.ts";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";
import { createSession, type Format, type Ports, type Report, type State } from "./session.ts";

const left = { id: "A", name: "record.bin", size: 64 };
const right = { ...left, id: "B" };
const pin = "aB".repeat(32),
  code = "34".repeat(32);
const encode = (text: string) => new TextEncoder().encode(text);
const prefix = {
  origin: "62",
  size: 15,
  root: "11".repeat(32),
  intakeSignedAt: 100,
  witnesses: [{ index: 0, name: "63", signedAt: 101 }],
};
const final = { ...prefix, size: 16, root: "22".repeat(32) };
const report: Report = {
  left: { throughCanvass: prefix, final },
  right: {
    throughCanvass: prefix,
    final: { ...final, witnesses: [{ index: 0, name: "63", signedAt: 102 }] },
  },
};
const matching = encode(JSON.stringify(report));
function frame(format: Format): Uint8Array {
  const bytes = new Uint8Array(64);
  const view = new DataView(bytes.buffer);
  if (format === "SVT1") {
    view.setUint32(4, 15);
    view.setUint32(28, 1);
  } else {
    view.setUint32(4, 1);
    view.setUint32(8, 52);
    view.setUint32(52, 15);
  }
  return bytes;
}
function bench(overrides: Partial<Ports> = {}, format: Format = "SVT1") {
  const reads: string[] = [];
  const changes: State[] = [];
  let time = 200;
  const session = createSession({
    now: () => ++time,
    read: async (file) => {
      reads.push(file.id);
      return frame(format);
    },
    compare: async (request) => {
      assert.equal(request.policy, null);
      assert.equal(request.format, format);
      assert.equal(request.mode, "live");
      assert.deepEqual(request.pin, new Uint8Array(32).fill(0xab));
      assert.deepEqual(request.code, new Uint8Array(32).fill(0x34));
      assert.deepEqual(request.left, frame(format));
      assert.deepEqual(request.right, frame(format));
      return matching;
    },
    ...overrides,
  });
  const stop = session.subscribe((state) => {
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
    assert.equal(state.report !== null, state.status === "agreed");
    assert.equal(state.conflict !== null, state.status === "conflict");
    changes.push(state);
  });
  async function fill() {
    await session.send({ type: "mode", value: "live" });
    await session.send({ type: "format", value: format });
    await session.send({ type: "pin", value: pin });
    await session.send({ type: "code", value: code });
    await session.send({ type: "label", side: "left", value: "Archive" });
    await session.send({ type: "file", side: "left", file: left });
    await session.send({ type: "file", side: "right", file: right });
    assert(session.state().ready);
  }
  return { ...session, reads, changes, stop, fill };
}

// A missing request, truncated read or mismatched family cannot select the
// unsigned comparison. Merely changing presentation modes clears any verdict.
{
  let bytes = new Uint8Array(29);
  const run = bench({
    read: async () => bytes,
    compare: async () => {
      throw new Error("unexpected-dispatch");
    },
  });
  await run.fill();
  const policy = { id: "request", name: "mine.svr", size: 4191 };
  await run.send({ type: "signed", value: true });
  assert(!run.state().ready);
  await run.send({ type: "requestFile", file: { ...policy, size: 29 } });
  assert(run.state().requestFileInvalid && !run.state().ready);
  await run.send({ type: "requestFile", file: policy });
  assert(run.state().ready);
  assert.equal((await run.send({ type: "compare" })).reason, "source.policy");
  bytes = new Uint8Array(4191);
  bytes[4] = 1;
  assert.equal((await run.send({ type: "compare" })).reason, "source.policy");
  for (const [size, problem] of [
    [tallyLimit + sourceOverhead, null],
    [tallyLimit + sourceOverhead + 1, "oversize"],
  ] as const) {
    await run.send({ type: "file", side: "right", file: { ...right, size } });
    assert.equal(run.state().right.problem, problem);
  }
  await run.send({ type: "window", value: true });
  assert(!run.state().window);
  await run.send({ type: "signed", value: false });
  assert.equal(run.state().requestFile, null);
  assert.equal(run.state().right.problem, "oversize");
  run.stop();
}

for (const format of ["SVT1", "SVX1"] as const) {
  const run = bench({}, format);
  const initial = run.state();
  assert.equal(initial.mode, null);
  assert.equal(initial.format, null);
  assert.equal(await run.send({ type: "compare" }), initial);
  await run.fill();
  assert.equal(run.state().left.file, left);
  assert.equal(run.state().left.label, "Archive");
  assert.equal(run.state().left.selectedAt, 201);
  assert.equal(run.state().right.selectedAt, 202);
  const task = run.send({ type: "compare" });
  assert.equal(run.state().status, "checking");
  assert.equal(run.state().ready, false);
  await run.send({ type: "compare" });
  await run.send({ type: "label", side: "left", value: "ignored" });
  const result = await task;
  assert.equal(result.status, "agreed");
  assert.equal(result.left.label, "Archive");
  assert.deepEqual(result.report, report);
  assert.deepEqual(run.reads, ["A", "B"]);
  const edited = await run.send({ type: "file", side: "left", file: { ...left, id: "C" } });
  assert.equal(edited.status, "editing");
  assert.equal(edited.left.label, "");
  assert.equal(edited.left.selectedAt, 203);
  assert.equal(edited.report, null);
  assert.deepEqual(await run.send({ type: "reset" }), initial);
  run.stop();
  const count = run.changes.length;
  await run.send({ type: "format", value: format });
  assert.equal(run.changes.length, count);
}

{
  const run = bench();
  await run.fill();
  for (const field of ["pin", "code"] as const) {
    for (const value of ["", "f".repeat(63), pin + " ", "gg".repeat(32)]) {
      const state = await run.send({ type: field, value });
      assert.equal(field === "pin" ? state.pinInvalid : state.codeInvalid, value !== "");
      assert(!state.ready);
      assert.equal(await run.send({ type: "compare" }), state);
    }
    await run.send({ type: field, value: field === "pin" ? pin : code });
  }
  for (const side of ["left", "right"] as const) {
    for (const [size, problem] of [
      [0, "empty"],
      [tallyLimit + 1, "oversize"],
    ] as const) {
      const invalid = await run.send({ type: "file", side, file: { ...left, size } });
      assert.equal(invalid[side].problem, problem);
      assert(!invalid.ready);
      await run.send({ type: "compare" });
    }
    assert((await run.send({ type: "file", side, file: { ...left, size: tallyLimit } })).ready);
  }
  assert.deepEqual(run.reads, []);
}

// A valid history may miss the reviewer's clock policy. A report for a
// different clock or the ordinary non-review reply cannot answer that request.
const timely = { threshold: 1, inWindow: [0], stale: [], future: [], quorum: true, source: null };
const review = {
  ...report,
  policy: { now: 101, maxAge: 0, futureSkew: 0, sourcesRequired: false },
  assessment: {
    left: timely,
    right: { ...timely, inWindow: [], future: [0], quorum: false },
  },
  satisfied: false,
};
for (const format of ["SVT1", "SVX1"] as const) {
  let response = encode(JSON.stringify(review));
  const run = bench(
    {
      compare: async ({ policy }) => {
        const expected = new Uint8Array(29);
        expected.set(encode("SVR1"));
        expected[4] = format === "SVX1" ? 1 : 0;
        expected[12] = 101;
        assert.deepEqual(policy, expected);
        return response;
      },
    },
    format,
  );
  const initial = run.state();
  assert.equal(initial.window, false);
  await run.fill();
  await run.send({ type: "window", value: true });
  assert(!run.state().ready);
  for (const type of ["now", "maxAge", "futureSkew"] as const) {
    await run.send({ type, value: "0" });
  }
  for (const [type, flag] of [
    ["now", "nowInvalid"],
    ["maxAge", "maxAgeInvalid"],
    ["futureSkew", "futureSkewInvalid"],
  ] as const) {
    for (const value of ["", "01", "-1", "1e3", " 1", "1.5", "9007199254740992"]) {
      const state = await run.send({ type, value });
      assert.equal(state[flag], value !== "");
      assert(!state.ready);
      assert.equal(await run.send({ type: "compare" }), state);
    }
    assert((await run.send({ type, value: "9007199254740991" })).ready);
    await run.send({ type, value: type === "now" ? "101" : "0" });
  }
  assert.deepEqual(run.reads, []);
  const result = await run.send({ type: "compare" });
  assert.equal(result.status, "agreed");
  assert.deepEqual(result.review, review);
  const edited = await run.send({ type: "maxAge", value: "1" });
  assert.equal(edited.review, null);
  assert.equal(edited.report, null);
  await run.send({ type: "maxAge", value: "0" });
  for (const wrong of [report, { ...review, policy: { ...review.policy, now: 102 } }]) {
    response = encode(JSON.stringify(wrong));
    const state = await run.send({ type: "compare" });
    assert.equal(state.status, "incomplete");
    assert.equal(state.reason, "invalid-response");
    assert.equal(state.review, null);
  }
  const off = await run.send({ type: "window", value: false });
  assert(off.ready);
  assert.deepEqual([off.now, off.maxAge, off.futureSkew], ["", "", ""]);
  assert.deepEqual(await run.send({ type: "reset" }), initial);
}

for (const conflict of ["definition", "voting", "canvass", "tally"] as const) {
  const reason = "log." + conflict + "-conflict";
  const run = bench({ compare: async () => encode("refuse " + reason) });
  await run.fill();
  const state = await run.send({ type: "compare" });
  assert.equal(state.status, "conflict");
  assert.equal(state.conflict, conflict);
  assert.equal(state.reason, reason);
  const edited = await run.send({ type: "code", value: pin });
  assert.equal(edited.conflict, null);
  assert.equal(edited.reason, null);
}

for (const [ports, reason] of [
  [{ read: async () => new Uint8Array(63) }, "read"],
  [
    {
      read: async () => {
        throw Error("private-path");
      },
    },
    "read",
  ],
  [
    {
      compare: async () => {
        throw Error("private-path");
      },
    },
    "unavailable",
  ],
  [
    {
      compare: async () => {
        throw Error("wasm-timeout");
      },
    },
    "timeout",
  ],
  [{ compare: async () => encode("refuse log.other-conflict") }, "log.other-conflict"],
  [{ compare: async () => encode("refuse tally.combine") }, "tally.combine"],
  [{ compare: async () => encode("refuse log.tally-conflict\n") }, "invalid-response"],
  [{ compare: async () => encode("{}") }, "invalid-response"],
  [
    {
      compare: async () =>
        encode(
          JSON.stringify({
            ...report,
            right: report.left,
            left: { ...report.left, final: prefix },
          }),
        ),
    },
    "invalid-response",
  ],
] as const) {
  const run = bench(ports);
  await run.fill();
  const state = await run.send({ type: "compare" });
  assert.equal(state.status, "incomplete");
  assert.equal(state.reason, reason);
  assert(!JSON.stringify(state).includes("private-path"));
}

// Even a port that ignores its signal cannot hold send() open or overwrite a
// new result. The stale read must never advance to a second read or a worker.
for (const step of ["read", "compare"] as const) {
  const started = Promise.withResolvers<AbortSignal>();
  const blocked = Promise.withResolvers<Uint8Array>();
  let reads = 0,
    comparisons = 0;
  const run = bench({
    read: async (_file, signal) => {
      if (++reads === 1 && step === "read") {
        started.resolve(signal);
        return blocked.promise;
      }
      return frame("SVT1");
    },
    compare: async (_request, signal) => {
      if (++comparisons === 1 && step === "compare") {
        started.resolve(signal);
        return blocked.promise;
      }
      return matching;
    },
  });
  await run.fill();
  const old = run.send({ type: "compare" });
  const signal = await started.promise;
  const cancelled = await run.send({ type: step === "read" ? "cancel" : "reset" });
  assert(signal.aborted);
  assert.equal(await old, cancelled);
  assert.equal(cancelled.status, step === "read" ? "cancelled" : "editing");
  if (step === "compare") await run.fill();
  const newer = await run.send({ type: "compare" });
  assert.equal(newer.status, "agreed");
  const before = [reads, comparisons, run.changes.length];
  blocked.resolve(step === "read" ? frame("SVT1") : encode("refuse log.tally-conflict"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(run.state(), newer);
  assert.deepEqual([reads, comparisons, run.changes.length], before);
}
console.log(
  "Offline comparison session passed both formats, signed conflict stages and cancellation.",
);
