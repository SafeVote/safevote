// Run under deploy/test-postgres.sh with its disposable tenant and socket.
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { countSignerRecorder, writer } from "../../tests/count-signer-recorder.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const dir = mkdtempSync(join(socket, "count-signer-"));
const owner = connect("sv_owner");
const pool = connect(writer);
try {
  await install(owner, writer);
  await countSignerRecorder(
    dir,
    (pins, initial, binding) => openPostgresRecordingStore(pool, pins, initial, binding),
    "external",
    [],
  );
  console.log(
    "PostgreSQL retained both signed contest rows and refused a shorter independent count prefix.",
  );
} finally {
  await pool.end();
  await owner.end();
  rmSync(dir, { recursive: true, force: true });
}
