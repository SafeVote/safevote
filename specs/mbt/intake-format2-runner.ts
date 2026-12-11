// Compare the same two Quint runs with either recorder's locked decisions.
// The test clock supplies model time. Both stores do real Lean validation.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Slot } from "../../remote/format2/persistence.ts";
import type { Head, Pins } from "../../remote/format2/recording.ts";
import { fieldsOf, item, itemsOf, textOf } from "../../tests/helpers.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { trace } from "./trace.ts";

export interface Snapshot {
  high: number;
  frozen: Head | null;
  slots: Slot[];
}
export interface Observation {
  freezing: boolean;
  before: Snapshot;
}
type Open = (
  path: string,
  pins: Pins,
  history: Buffer,
  samples: readonly number[],
) => Promise<{
  store: RecordingStore;
  // Queue a second writer behind dispatch, before the reservation lock.
  freeze(head: Head): Promise<Head & { history: Buffer }>;
  observations(): Observation[] | Promise<Observation[]>;
  read(): Snapshot | Promise<Snapshot>;
  close(): void | Promise<void>;
}>;

// Map the model's [1,3) to the authenticated election's [100,200).
function seconds(value: unknown) {
  const digit = textOf(fieldsOf(value)["#bigint"]);
  assert(/^[0-3]$/.test(digit));
  return item([0, 100, 150, 200], Number(digit));
}

export async function replayIntake(backend: string, open: Open): Promise<void> {
  const { pins, history, reissue, replacement } = await scheduledElection();
  const dir = mkdtempSync(join(tmpdir(), "sv-intake-format2-"));
  async function replay(name: "skewTest" | "emptyFreezeTest") {
    const states = trace(dir, "admission-window", "admissionWindow", name);
    const skew = name === "skewTest";
    const packet = skew ? "A" : "B";
    const steps = skew
      ? ["tick", "dispatch", "tick", "reserve", "tick", "dispatch", "reserve"]
      : ["tick", "dispatch", "tick", "freeze", "reserve"];
    assert.equal(states.length, steps.length + 1);
    const samples = steps.flatMap((step, i) =>
      step === "tick" ? [] : [seconds(item(states, i)["now"])],
    );
    const driver = await open(join(dir, name), pins, history, samples);
    let calls = 0;
    try {
      const head = await driver.store.head();
      function submit() {
        return driver.store.reissue(head, reissue, replacement.credential, async () => {
          calls++;
          throw Error("stop-at-reservation");
        });
      }
      if (skew) {
        // Both samples are inside the window. Retry when the clock catches up.
        await assert.rejects(submit(), { message: "outside-window" });
        assert.equal((await driver.observations()).length, 2);
        assert.equal(calls, 0);
        await assert.rejects(submit(), { message: "stop-at-reservation" });
        assert.equal(calls, 1);
      } else {
        const [, frozen] = await Promise.all([
          assert.rejects(submit(), { message: "recording-frozen" }),
          driver.freeze(head),
        ]);
        assert.deepEqual(frozen, head);
        assert.equal(calls, 0);
      }
      const reads = await driver.observations();
      assert.equal(reads.length, samples.length);
      const final = await driver.read();
      assert.equal(final.slots.length, calls);
      assert.deepEqual(await driver.store.head(), head);
      // Ticks leave the durable state unchanged. Only the three kinds of
      // locked decision consume a sample and its pre-transaction snapshot.
      let next = 0;
      let checking = false;
      for (const [i, state] of states.entries()) {
        const label = backend + " " + name + " state " + i;
        const step = steps[i];
        const { high, frozen, slots } = step ? item(reads, next).before : final;
        assert.equal(high, seconds(state["high"]), label);
        if (frozen) {
          assert.equal(frozen.size, head.size, label);
          assert.equal(frozen.root, head.root, label);
        }
        assert.equal(state["frozenAt"], frozen ? "" : "-", label);
        assert.equal(slots.length, state["slot"] === "" ? 0 : 1, label);
        if (slots.length) {
          const row = item(slots, 0);
          assert.equal(row.position, head.size, label);
          assert(reissue.equals(row.payload), label);
          assert(replacement.credential.equals(row.credential), label);
          assert.equal(row.note, null, label);
        }
        assert.equal(state["slot"], slots.length ? packet : "", label);
        assert.equal(state["saved"], "", label);
        assert.equal(state["reply"], "", label);
        assert.deepEqual(
          itemsOf(fieldsOf(state["checking"])["#set"]),
          checking ? [packet] : [],
          label,
        );
        if (!step || step === "tick") continue;
        assert.equal(item(reads, next++).freezing, step === "freeze", label);
        if (step !== "freeze") checking = step === "dispatch";
      }
      return states.length;
    } finally {
      await driver.close();
    }
  }
  try {
    const skew = await replay("skewTest");
    const freeze = await replay("emptyFreezeTest");
    console.log(
      "Format 2",
      backend,
      "matched",
      skew + freeze,
      "states across clock rollback and freeze during validation.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
