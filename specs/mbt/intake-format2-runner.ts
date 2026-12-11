// Compare the same Quint runs with either recorder's locked decisions.
// The test clock supplies model time. Both stores do real Lean validation.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Slot } from "../../remote/format2/persistence.ts";
import type { Head, Pins } from "../../remote/format2/recording.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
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
  readonly store: RecordingStore;
  restart(): Promise<void>;
  // Queue a second writer behind dispatch, before the reservation lock.
  freeze(head: Head): Promise<Head & { history: Buffer }>;
  observations(): Observation[] | Promise<Observation[]>;
  read(): Snapshot | Promise<Snapshot>;
  close(): void | Promise<void>;
}>;

function unexpected(): never {
  throw Error("unexpected witness request");
}

// Map the model's [1,3) to the authenticated election's [100,200).
function seconds(value: unknown) {
  const digit = textOf(fieldsOf(value)["#bigint"]);
  assert(/^[0-3]$/.test(digit));
  return item([0, 100, 150, 200], Number(digit));
}

export async function replayIntake(backend: string, open: Open): Promise<void> {
  const { pins, history, reissue, replacement, operators } = await scheduledElection();
  const dir = mkdtempSync(join(tmpdir(), "sv-intake-format2-"));
  function compareState(
    label: string,
    state: Record<string, unknown>,
    { high, frozen, slots }: Snapshot,
    expected: {
      first: Head;
      tip: Head;
      packet: string;
      checking: boolean;
      reply: string;
      note?: Buffer | undefined;
    },
  ) {
    const { first, tip, packet, checking, reply, note } = expected;
    assert.equal(high, seconds(state["high"]), label);
    assert.equal(slots.length, state["slot"] === "" ? 0 : 1, label);
    if (slots.length) {
      const row = item(slots, 0);
      assert.equal(row.position, first.size, label);
      assert(reissue.equals(row.payload), label);
      assert(replacement.credential.equals(row.credential), label);
      if (note) assert(row.note && note.equals(row.note), label);
      else assert.equal(row.note, null, label);
    }
    const saved = slots[0]?.note ? packet : "";
    assert.equal(state["slot"], slots.length ? packet : "", label);
    assert.equal(state["saved"], saved, label);
    if (frozen) {
      assert.equal(frozen.size, tip.size, label);
      assert.equal(frozen.root, tip.root, label);
    }
    assert.equal(state["frozenAt"], frozen ? saved : "-", label);
    assert.equal(state["reply"], reply, label);
    assert.deepEqual(itemsOf(fieldsOf(state["checking"])["#set"]), checking ? [packet] : [], label);
  }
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
        compareState(label, state, step ? item(reads, next).before : final, {
          first: head,
          tip: head,
          packet,
          checking,
          reply: "",
        });
        if (!step || step === "tick") continue;
        assert.equal(item(reads, next++).freezing, step === "freeze", label);
        if (step !== "freeze") checking = step === "dispatch";
      }
      return states.length;
    } finally {
      await driver.close();
    }
  }
  async function drain() {
    const states = trace(dir, "admission-window", "admissionWindow", "drainTest");
    assert.equal(states.length, 13);
    // Dispatch, reserve, refused freeze, successful freeze, rival dispatch.
    // Neither completing the pending slot nor replaying it samples time.
    const samples = [1, 2, 4, 7, 11].map((i) => seconds(item(states, i)["now"]));
    const driver = await open(join(dir, "drainTest"), pins, history, samples);
    try {
      const first = await driver.store.head();
      const key = replacement.credential;
      let note: Buffer | undefined;
      let tip = first;
      function compare(i: number, snapshot: Snapshot, reply = "") {
        compareState(backend + " drainTest state " + i, item(states, i), snapshot, {
          first,
          tip,
          packet: "A",
          checking: i === 2,
          reply,
          note,
        });
      }
      compare(0, await driver.read());
      let checkpoint: Buffer | undefined;
      await assert.rejects(
        driver.store.reissue(first, reissue, key, async (request) => {
          checkpoint = Buffer.from(request);
          throw Error("witness-offline");
        }),
        { message: "witness-offline" },
      );
      assert(checkpoint);
      assert.equal((await driver.observations()).length, 2);
      compare(3, await driver.read());
      await assert.rejects(driver.store.freeze(first), { message: "recording-pending" });
      const locked = await driver.observations();
      assert.equal(locked.length, 3);
      compare(1, item(locked, 0).before);
      compare(2, item(locked, 1).before);
      compare(4, item(locked, 2).before);
      compare(5, await driver.read());

      await driver.restart();
      assert.deepEqual(await driver.store.head(), first);
      compare(6, await driver.read());
      const saved = await driver.store.resume(async (request) => {
        assert.deepEqual(request, checkpoint);
        assert.equal(note, undefined);
        note = Buffer.from(await operators.witness(request));
        return note;
      });
      assert(saved && "handle" in saved && note);
      tip = await driver.store.head();
      assert.equal(tip.size, first.size + 1);
      assert.equal(saved.position, first.size);
      assert.equal(tip.root, saved.root);
      assert.deepEqual(tip.history, saved.history);
      assert.equal((await driver.observations()).length, 3);
      assert.deepEqual(await driver.store.freeze(tip), tip);
      const frozen = await driver.observations();
      assert.equal(frozen.length, 4);
      compare(7, item(frozen, 3).before, "A");
      compare(8, await driver.read(), "A");

      await driver.restart();
      assert.deepEqual(await driver.store.head(), tip);
      compare(9, await driver.read());
      compare(10, await driver.read());
      assert.deepEqual(await driver.store.reissue(first, reissue, key, unexpected), saved);
      assert.equal((await driver.observations()).length, 4);
      // B only tests dispatch. Freeze must refuse distinct bytes before
      // validating this ballot from a separate election.
      await assert.rejects(driver.store.record(tip, draftFixture().submission, unexpected), {
        message: "recording-frozen",
      });
      const final = await driver.observations();
      assert.equal(final.length, samples.length);
      compare(11, item(final, 4).before, "A");
      compare(12, await driver.read());
      assert.deepEqual(await driver.store.head(), tip);
      return states.length;
    } finally {
      await driver.close();
    }
  }
  try {
    const skew = await replay("skewTest");
    const freeze = await replay("emptyFreezeTest");
    const drained = await drain();
    console.log(
      "Format 2",
      backend,
      "matched",
      skew + freeze + drained,
      "states across clock rollback, freeze during validation and pending recovery.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
