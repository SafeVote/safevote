import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRecordingStore } from "../remote/format2/store.ts";
import { countSignerRecorder } from "./count-signer-recorder.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-signer-recorder-"));
try {
  await countSignerRecorder(
    dir,
    (pins, initial, binding) =>
      openRecordingStore(join(dir, "primary"), pins, initial, undefined, binding),
    "rehearsal",
    ["primary"],
  );
  console.log(
    "SQLite retained both signed contest rows and detected a shorter prefix and a combined restore.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
