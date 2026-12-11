import { recoverSQLiteAcknowledgment } from "../../remote/format2/store.ts";
import { acknowledgeRecordingCommand } from "../acknowledge-recording.ts";

await acknowledgeRecordingCommand("sqlite", (pins, authority, prefix, expected, primary) =>
  recoverSQLiteAcknowledgment(primary, pins, { writer: "supervisor", authority }, prefix, expected),
);
