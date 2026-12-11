// Run the signed revision race with independent writer and observer connections.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { Slot } from "../remote/format2/persistence.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { statement } from "../remote/sqlite.ts";
import { replayRevisionRival } from "../specs/mbt/revision-rival-runner.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-revision-rival-"));
try {
  await replayRevisionRival("SQLite", async (pins, initial) => {
    const path = join(mkdtempSync(join(dir, "poll-")), "recorder.sqlite");
    const writers: RecordingStore[] = [];
    function closeWriters() {
      for (const writer of writers.splice(0)) writer.close();
    }
    async function open(opening?: Buffer) {
      const store = await openRecordingStore(path, pins, opening);
      writers.push(store);
      return store;
    }
    let reader: DatabaseSync | undefined;
    function close() {
      reader?.close();
      closeWriters();
    }
    try {
      const first = await open(initial);
      const second = await open();
      reader = new DatabaseSync(path, { readOnly: true });
      const rows = statement<Slot>(
        reader,
        "SELECT position, payload, credential, note FROM slots ORDER BY position",
      );
      return {
        first,
        second,
        async reopen() {
          closeWriters();
          return open();
        },
        slots: () => Promise.resolve(rows.all()),
        close,
      };
    } catch (error) {
      close();
      throw error;
    }
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
