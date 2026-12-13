// Follow recording.resignedRetryTest against SQLite and the native verifier.
// The witness pause exposes the reservation before the original receipt is saved.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkRecording, type Recording } from "../../remote/format2/recording.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { fieldsOf, item, itemsOf } from "../../tests/helpers.ts";
import { resignedFixture } from "../../tests/recording-resigned.ts";
import { trace } from "./trace.ts";

const noWitness = async () => assert.fail("already-recorded ballot asked for a witness");

export async function replayResigned(dir: string): Promise<void> {
  const states = trace(dir, "recording", "recording", "resignedRetryTest");
  const { pins, initial, first, again, bad, note } = resignedFixture();
  assert(!first.equals(again) && !first.equals(bad));
  const path = join(dir, "resigned.sqlite");
  let store = await openRecordingStore(path, pins, initial);
  const db = new DatabaseSync(path, { readOnly: true });
  const slots = db.prepare("SELECT position, payload, note FROM slots ORDER BY position");
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<Buffer>();
  let recording: Promise<Recording> | undefined;
  try {
    const expected = await store.head();
    const receipt = await checkRecording(pins, initial, first, note);
    const inspect = (index: number) => {
      const state = item(states, index);
      const model = fieldsOf(state["db"]);
      const pending = itemsOf(fieldsOf(model["pending"])["#set"]);
      const saved = itemsOf(fieldsOf(model["saved"])["#map"]).map(itemsOf);
      const rows = slots.all();
      assert.equal(rows.length, pending.length + saved.length);
      if (rows.length > 0) {
        const row = item(rows, 0);
        assert.equal(row["position"], expected.size);
        const bytes = row["payload"];
        assert(bytes instanceof Uint8Array && first.equals(bytes));
        if (saved.length === 0) {
          assert.equal(fieldsOf(item(pending, 0))["packet"], "A");
          assert.equal(row["note"], null);
        } else {
          assert.deepEqual(saved[0], [
            "A",
            { candidate: { prior: [], packet: "A" }, signature: { "#bigint": "1" } },
          ]);
          const witnessed = row["note"];
          assert(witnessed instanceof Uint8Array && note.equals(witnessed));
        }
      }
      return state;
    };
    assert.equal(states.length, 10);
    inspect(0); // initial
    inspect(1); // proposed, no write yet
    recording = store.record(expected, first, async () => {
      entered.resolve();
      return release.promise;
    });
    await Promise.race([entered.promise, recording.then(() => assert.fail("missing witness"))]);
    inspect(2); // reserved
    inspect(3); // checkRecording above verified the same note
    release.resolve(note);
    assert.deepEqual(await recording, receipt);
    inspect(4); // committed
    inspect(5); // first response lost
    store.close();
    store = await openRecordingStore(path, pins);
    inspect(6); // restart
    await assert.rejects(store.record(expected, bad, noWitness), /^Error: stale-head$/);
    function replyJob(index: number) {
      const workers = itemsOf(fieldsOf(inspect(index)["workers"])["#map"]).map(itemsOf);
      const second = workers.find(([key]) => fieldsOf(key)["#bigint"] === "2");
      assert(second);
      return fieldsOf(item(second, 1));
    }
    assert.equal(replyJob(7)["tag"], "Idle");
    assert.deepEqual(await store.record(expected, again, noWitness), receipt);
    const returned = replyJob(8);
    assert.equal(returned["tag"], "Sending");
    assert.equal(fieldsOf(fieldsOf(returned["value"])["candidate"])["packet"], "A");
    assert.equal(itemsOf(fieldsOf(inspect(9)["released"])["#set"]).length, 1);
    assert.deepEqual(await store.head(), {
      size: expected.size + 1,
      root: receipt.root,
      history: receipt.history,
    });
    console.log("Replayed ten recording states through restart and an authenticated re-signature.");
  } finally {
    release.resolve(Buffer.alloc(0));
    if (recording) await Promise.allSettled([recording]);
    db.close();
    store.close();
  }
}
