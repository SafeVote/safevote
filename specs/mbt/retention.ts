import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { replayRetention } from "./retention-runner.ts";

await replayRetention("SQLite", async (file, pins, initial) => {
  const primary = await openRecordingStore(file, pins, initial);
  const db = new DatabaseSync(file);
  const head = db.prepare(
    `SELECT history, EXISTS(SELECT 1 FROM frozen f WHERE f.size=h.size AND f.root=h.root) AS frozen
     FROM history h ORDER BY size DESC LIMIT 1`,
  );
  return {
    primary,
    async readPrimary() {
      const row = head.get();
      assert(row);
      return { history: row["history"], frozen: row["frozen"] === 1 };
    },
    reopen: () => openRecordingStore(file, pins),
    async restoreOpen() {
      assert.equal(db.prepare("DELETE FROM frozen WHERE id=1").run().changes, 1);
    },
    close: () => db.close(),
  };
});
