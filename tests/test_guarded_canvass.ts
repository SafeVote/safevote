import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openRecordingStore } from "../remote/format2/store.ts";
import { statement } from "../remote/sqlite.ts";
import { guardedCanvass, type JournalRow } from "./guarded-canvass.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-guarded-canvass-"));
try {
  await guardedCanvass("SQLite", dir, async (path, pins, initial, binding) => {
    const raw = await openRecordingStore(path, pins, initial, () => 200, binding);
    const db = new DatabaseSync(path);
    const journal = statement<JournalRow>(db, "SELECT stage,request,response FROM journal");
    return {
      raw,
      rows() {
        return journal.all().map(({ stage, request, response }) => ({
          stage,
          request: Buffer.from(request),
          response: Buffer.from(response),
        }));
      },
      async refuseOrdinaryReplay() {
        const mismatch = { message: "custody-mismatch" };
        await assert.rejects(openRecordingStore(path, pins), mismatch);
        // Even a restored ordinary election marker must not mask the
        // independent binding, before or after the final acknowledgement.
        const replace = db.prepare("UPDATE election SET custody_id=? WHERE id=1 AND custody_id=?");
        const id = binding.authority.id;
        assert.equal(replace.run("ordinary", id).changes, 1);
        try {
          await assert.rejects(openRecordingStore(path, pins), mismatch);
        } finally {
          assert.equal(replace.run(id, "ordinary").changes, 1);
        }
      },
      corruptWrite(stage) {
        db.exec(
          stage
            ? `CREATE TRIGGER corrupt AFTER INSERT ON journal WHEN NEW.stage='${stage}'
          BEGIN UPDATE journal SET response=x'00' WHERE stage=CASE NEW.stage
            WHEN 'close-witness' THEN 'canvass' WHEN 'counts' THEN 'guardians' ELSE 'counts' END; END`
            : "DROP TRIGGER corrupt",
        );
      },
      remove(stage) {
        assert.equal(db.prepare("DELETE FROM journal WHERE stage=?").run(stage).changes, 1);
      },
      restore({ stage, request, response }) {
        assert.equal(
          db.prepare("INSERT INTO journal VALUES(1,?,?,?)").run(stage, request, response).changes,
          1,
        );
      },
      close() {
        db.close();
      },
    };
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
