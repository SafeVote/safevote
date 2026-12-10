import { DatabaseSync } from "node:sqlite";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { replayRetention } from "./retention-runner.ts";

await replayRetention("SQLite", async (file, pins, initial) => {
  const primary = await openRecordingStore(file, pins, initial);
  const db = new DatabaseSync(file, { readOnly: true });
  const head = db.prepare("SELECT history FROM history ORDER BY size DESC LIMIT 1");
  return {
    primary,
    async readHistory() {
      return head.get()?.["history"];
    },
    close: () => db.close(),
  };
});
