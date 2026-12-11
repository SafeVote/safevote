import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openRecordingStore } from "../remote/format2/store.ts";
import { statement } from "../remote/sqlite.ts";
import { countRecovery, type JournalRow } from "./count-recovery.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-count-recovery-"));
try {
  await countRecovery("SQLite", dir, async (path, pins, initial, binding) => {
    const raw = await openRecordingStore(path, pins, initial, undefined, binding);
    const db = new DatabaseSync(path, { readOnly: true });
    const journal = statement<JournalRow>(
      db,
      "SELECT stage,request,response FROM journal ORDER BY stage",
    );
    return {
      raw,
      rows() {
        return journal.all().map(({ stage, request, response }) => ({
          stage,
          request: Buffer.from(request),
          response: Buffer.from(response),
        }));
      },
      close() {
        db.close();
      },
    };
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
