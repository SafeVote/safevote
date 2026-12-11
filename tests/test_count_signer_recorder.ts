import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRecordingStore } from "../remote/format2/store.ts";
import { countSignerRecorder } from "./count-signer-recorder.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-signer-recorder-"));
try {
  await countSignerRecorder(
    dir,
    (directory) => (pins, initial, binding) =>
      openRecordingStore(join(directory, "primary"), pins, initial, undefined, binding),
    "rehearsal",
    ["primary"],
    {
      async read() {
        const db = new DatabaseSync(join(dir, "primary"), { readOnly: true });
        try {
          const bytes = db.prepare("SELECT response FROM journal WHERE stage='counts'").get()?.[
            "response"
          ];
          if (!bytes) return undefined;
          assert(bytes instanceof Uint8Array);
          return Buffer.from(bytes);
        } finally {
          db.close();
        }
      },
      async rollback() {
        const primary = join(dir, "primary");
        const db = new DatabaseSync(primary);
        const old = db
          .prepare("DELETE FROM journal WHERE stage='counts' RETURNING request,response")
          .get();
        db.close();
        assert(old);
        const request = old["request"],
          response = old["response"];
        assert(request instanceof Uint8Array && response instanceof Uint8Array);
        return async () => {
          const fresh = new DatabaseSync(primary);
          try {
            fresh.prepare("INSERT INTO journal VALUES(1,'counts',?,?)").run(request, response);
          } finally {
            fresh.close();
          }
        };
      },
    },
  );
  console.log(
    "SQLite retained both signed contest rows and detected a shorter prefix and a combined restore.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
