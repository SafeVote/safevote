import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { openRecordingStore, recoverSQLiteClock } from "../remote/format2/store.ts";
import { checkClockRepair } from "./recover-clock.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-clock-"));
const file = join(dir, "recording.sqlite");
let now = 0;
const clock = mock.method(Date, "now", () => now * 1000);
try {
  await checkClockRepair(dir, "supervisor", {
    open: (pins, history, binding) => openRecordingStore(file, pins, history, undefined, binding),
    repair: (pins, binding, prefix, prior) =>
      recoverSQLiteClock(file, pins, binding, prefix, prior),
    async setTime(time) {
      now = time;
    },
    async high() {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const high = db.prepare("SELECT high FROM election").get()?.["high"];
        assert(typeof high === "number");
        return high;
      } finally {
        db.close();
      }
    },
    async replaceNote(position, note) {
      const db = new DatabaseSync(file);
      try {
        assert.equal(
          db.prepare("UPDATE slots SET note=? WHERE position=?").run(note, position).changes,
          1,
        );
      } finally {
        db.close();
      }
    },
  });
  console.log(
    "SQLite stopped clock repair checked at opening and after a ballot and signed reissue.",
  );
} finally {
  clock.mock.restore();
  rmSync(dir, { recursive: true, force: true });
}
