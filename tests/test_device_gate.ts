import assert from "node:assert/strict";
import type { PollState } from "../remote/format2/coordinator.ts";
import type { Reissued } from "../remote/format2/recording.ts";
import { deviceGate } from "../scripts/dev/device-gate.ts";

const names = ["primary", "second", "replacement"] as const;
function enabled(gate: ReturnType<typeof deviceGate>) {
  return names.filter((name) => gate.allowed(name));
}

const before = { size: 8, root: "ab".repeat(32), history: Buffer.of(8) };
function reissued(): Reissued {
  return {
    position: before.size,
    root: "cd".repeat(32),
    handle: "01".repeat(32),
    oldCredential: "02".repeat(32),
    newCredential: "03".repeat(32),
    effect: "void-earlier",
    history: Buffer.of(9),
  };
}

// The two operations overlap. Finishing the first one must not enable a
// signer while the second can still change which devices are valid.
const gate = deviceGate();
assert(Object.isFrozen(gate));
assert.deepEqual(enabled(gate), ["primary", "second"]);
assert.equal(gate.replacement(), undefined);
const replace = Promise.withResolvers<Reissued>();
const freeze = Promise.withResolvers<void>();
const replacing = gate.replace(() => {
  assert.deepEqual(enabled(gate), []);
  return replace.promise;
});
const freezing = gate.freeze(() => freeze.promise);
const result = reissued();
replace.resolve(result);
assert.deepEqual(await replacing, result);
result.history.fill(0);
gate.replacement()?.fill(0);
assert.deepEqual(gate.replacement(), Buffer.of(9));
assert.deepEqual(enabled(gate), []);
freeze.reject(Error("stale-head"));
await assert.rejects(freezing, /stale-head/);
assert.deepEqual(enabled(gate), ["second", "replacement"]);
assert.equal(gate.uncertain(), false);
assert.equal(gate.closed(), false);

// A late replay of a successful replacement cannot reopen a frozen poll.
const late = Promise.withResolvers<Reissued>();
const replay = gate.replace(() => late.promise);
await gate.freeze(async () => before);
assert(gate.closed());
late.resolve(reissued());
await replay;
assert.deepEqual(enabled(gate), []);

// Definite refusals leave the existing selection intact. Even a synchronous
// throw must release the gate and propagate to the terminal host.
for (const operation of ["replace", "freeze"] as const) {
  for (const reason of ["stale-head", "recording-pending", "outside-window", "still-open"]) {
    const open = deviceGate();
    const error = Error(reason);
    await assert.rejects(
      open[operation](() => {
        throw error;
      }),
      (actual) => actual === error,
    );
    assert(!open.closed() && !open.uncertain());
    assert.deepEqual(enabled(open), ["primary", "second"]);
  }
  const paused = deviceGate();
  const failure = Error("retention-failed");
  await assert.rejects(
    paused[operation](async () => {
      throw failure;
    }),
    (actual) => actual === failure,
  );
  assert(paused.uncertain());
  assert.deepEqual(enabled(paused), []);
  await paused.replace(async () => reissued());
  assert(paused.uncertain());
  assert.deepEqual(enabled(paused), []);
}

// Recovery uses the exact witnessed replacement, even when the latest
// admission is a later ballot. Neither the caller nor a reader owns that copy.
const recovered: PollState = {
  frozen: false,
  head: { size: 10, root: "ef".repeat(32), history: Buffer.of(10) },
  replacement: { before, result: reissued() },
};
const restarted = deviceGate(recovered);
recovered.frozen = true;
recovered.replacement?.result.history.fill(0);
assert(!restarted.uncertain() && !restarted.closed());
assert.deepEqual(enabled(restarted), ["second", "replacement"]);
assert.deepEqual(restarted.replacement(), Buffer.of(9));
const closed = deviceGate({ head: before, frozen: true });
assert(closed.closed() && !closed.uncertain());
assert.deepEqual(enabled(closed), []);
console.log("Device selection survived overlapping changes, ambiguous failures and poll recovery.");
