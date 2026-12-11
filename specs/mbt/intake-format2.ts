// An independent SQLite reader sees only the previous committed step.
import assert from "node:assert/strict";
import { basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Slot } from "../../remote/format2/persistence.ts";
import type { Head } from "../../remote/format2/recording.ts";
import { statement } from "../../remote/sqlite.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { item } from "../../tests/helpers.ts";
import { replayIntake, type Observation, type Snapshot } from "./intake-format2-runner.ts";

await replayIntake("SQLite", async (path, pins, history, samples) => {
  const dispatched = Promise.withResolvers<void>();
  const observations: Observation[] = [];
  function now(freezing: boolean) {
    const time = item(samples, observations.length);
    observations.push({ freezing, before: read() });
    dispatched.resolve();
    return time;
  }
  let store = await openRecordingStore(path, pins, history, () => now(false));
  const db = new DatabaseSync(path, { readOnly: true });
  const clock = statement<{ high: number }>(db, "SELECT high FROM election");
  const frozen = statement<Head>(db, "SELECT size, root FROM frozen");
  const slots = statement<Slot>(db, "SELECT position, payload, credential, note FROM slots");
  function read(): Snapshot {
    const row = clock.get();
    assert(row);
    return { high: row.high, frozen: frozen.get() ?? null, slots: slots.all() };
  }
  try {
    // Verify the opening before dispatch. The second connection can then
    // queue the freeze without a timer or a verifier stub.
    const other =
      basename(path) === "emptyFreezeTest"
        ? await openRecordingStore(path, pins, undefined, () => now(true))
        : undefined;
    return {
      get store() {
        return store;
      },
      async restart() {
        assert(!other);
        store.close();
        store = await openRecordingStore(path, pins, undefined, () => now(false));
      },
      read,
      observations: () => observations,
      async freeze(head) {
        assert(other);
        await dispatched.promise;
        return other.freeze(head);
      },
      close() {
        other?.close();
        db.close();
        store.close();
      },
    };
  } catch (error) {
    db.close();
    store.close();
    throw error;
  }
});
