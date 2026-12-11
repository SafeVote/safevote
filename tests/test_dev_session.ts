// Use a controlled paint boundary and a synthetic journey. No browser,
// verifier, service, real keys or timing assumptions enter these transitions.
import assert from "node:assert/strict";
import { createSession, type Ports, type State } from "../scripts/dev/session.ts";
import type { Election } from "../scripts/dev/journey.ts";

const election: Election = {
  pin: "ce".repeat(32),
  code: "11".repeat(32),
  title: "Test",
  rules: { known: true, lines: [{ key: "mode", args: [] }] },
  contests: [["Question", ["No", "Yes"]]],
};
const receipts = [
  { tracker: "12".repeat(32), revision: 1 },
  { tracker: "34".repeat(32), revision: 2 },
] as const;
const evidence = {
  totals: [0, 0, 1],
  rejection: "row.body-digest",
  record: Uint8Array.of(1, 2, 3),
  changed: Uint8Array.of(1, 2, 2),
};
const interrupted = { kind: "silent", code: null, status: null } as const;
const rejected = { kind: "check", code: "proof.share", status: null } as const;
const calls: string[] = [];
const downloads: [string, string | Uint8Array][] = [];
const progress: State["progress"][] = [];
let paint = Promise.withResolvers<void>();
let pending: number | undefined;
let failStart = false;
let failClose = true;
let casts = 0;

const ports: Ports = {
  linked: true,
  journey: {
    async start() {
      calls.push("start");
      if (failStart) throw Error("unavailable");
      pending = undefined;
      casts = 0;
      return election;
    },
    pending: () => pending,
    async cast(mark) {
      calls.push("cast-" + mark);
      switch (++casts) {
        case 1:
          pending = mark;
          throw Error("lost-reply");
        case 2:
          pending = undefined;
          return receipts[0];
        case 3:
          // Failure before signing must leave the replacement editable.
          throw Error("unavailable");
        default:
          return receipts[1];
      }
    },
    async finish() {
      calls.push("finish");
      if (failClose) throw Error("bad-proof");
      return evidence;
    },
  },
  painted: () => paint.promise,
  download: (name, data) => {
    downloads.push([name, data]);
  },
  failure: (error) =>
    error instanceof Error && error.message === "bad-proof" ? rejected : interrupted,
};
const unlinked = createSession({ ...ports, linked: false });
const initial = unlinked.state();
assert.equal(await unlinked.send({ type: "begin" }), initial);
assert.equal(calls.length, 0);

const { state, send, subscribe } = createSession(ports);
const unsubscribe = subscribe((s) => {
  if (s.busy) progress.push(s.progress);
});

// A second click while the first action is painting may not enqueue work.
async function act(type: "begin" | "cast" | "close", label: NonNullable<State["progress"]>) {
  const before = calls.length;
  paint = Promise.withResolvers<void>();
  const work = send({ type });
  assert.equal(state().busy, true);
  assert.equal(state().progress, label);
  const repeat = send({ type });
  const edit = send({ type: "select", mark: 1 });
  await Promise.resolve();
  assert.equal(calls.length, before);
  paint.resolve();
  await Promise.all([work, repeat, edit]);
  assert.equal(calls.length, before + 1);
  assert.equal(state().busy, false);
  assert.equal(state().progress, null);
}

assert.equal(state().step, 0);
assert(state().linked);
await send({ type: "original" });
await send({ type: "receipt", index: 0 });
assert.equal(downloads.length, 0);
await act("begin", "election");
assert.equal(state().step, 1);
assert.deepEqual(state().election, election);
assert.equal(state().attention?.place, "stage");

for (const mark of [-1, 0.5, 3, NaN]) await send({ type: "select", mark });
assert.equal(state().selection, null);
await send({ type: "begin" });
await send({ type: "close" });
await send({ type: "cast" });
assert(state().unmarked);
assert.equal(state().attention?.place, "choice");
assert.deepEqual(calls, ["start"]);
await send({ type: "select", mark: 0 });
assert.equal(state().unmarked, false);
await act("cast", "cast");
assert.deepEqual(state().failure, interrupted);
assert.equal(state().attention?.place, "failure");
assert.equal(state().pending, 0);
assert.equal(state().step, 1);
assert.equal(state().receipts.length, 0);

// Zero is a real choice. An uncertain return must keep it locked.
await send({ type: "select", mark: 2 });
assert.equal(state().selection, 0);
assert.equal(state().pending, 0);
await act("cast", "retry");
assert.deepEqual(calls, ["start", "cast-0", "cast-0"]);
assert.equal(state().failure, null);
assert.equal(state().step, 2);
assert.equal(state().pending, null);
assert.equal(state().selection, null);
assert.deepEqual(state().receipts, [receipts[0]]);

await send({ type: "select", mark: 1 });
await act("cast", "replace");
assert.equal(state().step, 2);
assert.equal(state().pending, null);
assert.deepEqual(state().receipts, [receipts[0]]);
await send({ type: "select", mark: 2 });
assert.equal(state().selection, 2);
await act("cast", "replace");
assert.deepEqual(calls.slice(-2), ["cast-1", "cast-2"]);
assert.equal(state().step, 3);
assert.deepEqual(state().receipts, receipts);
assert.equal(state().selection, null);

await act("close", "close");
assert.equal(state().step, 3);
assert.deepEqual(state().failure, rejected);
assert.equal(state().result, null);
assert.deepEqual(state().receipts, receipts);
await send({ type: "original" });
await send({ type: "changed" });
assert.equal(downloads.length, 0);
failClose = false;
await act("close", "close");
assert.equal(state().step, 4);
assert.equal(state().failure, null);
assert.deepEqual(state().result, { totals: evidence.totals, rejection: evidence.rejection });
assert.equal(downloads.length, 0);
for (const [index, receipt] of receipts.entries()) {
  await send({ type: "receipt", index });
  assert.deepEqual(downloads[index], [
    "receipt-" + receipt.revision + ".json",
    JSON.stringify({ pin: election.pin, code: election.code, ...receipt }),
  ]);
}
await send({ type: "original" });
await send({ type: "changed" });
assert.deepEqual(downloads.slice(2), [
  ["original.svt", evidence.record],
  ["changed.svt", evidence.changed],
]);
assert.deepEqual(progress, ["election", "cast", "retry", "replace", "replace", "close", "close"]);
unsubscribe();

const visit = state().visit;
failStart = true;
await act("begin", "election");
assert.deepEqual(state().failure, interrupted);
assert.equal(state().visit, visit);
assert.equal(state().step, 4);
assert.deepEqual(state().receipts, receipts);
failStart = false;
await act("begin", "election");
assert.equal(state().step, 1);
assert(state().visit > visit);
assert.equal(state().result, null);
assert.equal(state().selection, null);
assert.equal(state().pending, null);
assert.equal(state().failure, null);
assert.equal(state().unmarked, false);
assert.equal(state().receipts.length, 0);
await send({ type: "receipt", index: 1 });
await send({ type: "original" });
await send({ type: "changed" });
assert.equal(downloads.length, 4);
assert.equal(progress.length, 7);
console.log("Rehearsal progress, exact retries, replacement, close, downloads and restart passed.");
