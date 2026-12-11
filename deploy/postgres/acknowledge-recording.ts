import { acknowledgeRecordingCommand } from "../../scripts/acknowledge-recording.ts";
import { recoverPostgresAcknowledgment } from "./format2.ts";
import { pollWriterPool } from "./poll-store.ts";

await acknowledgeRecordingCommand("postgres", async (pins, authority, prefix, expected) => {
  const { writer, pool } = pollWriterPool();
  try {
    await recoverPostgresAcknowledgment(pool, pins, { writer, authority }, prefix, expected);
  } finally {
    await pool.end();
  }
});
