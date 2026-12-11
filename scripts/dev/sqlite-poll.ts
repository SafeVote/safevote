// The PostgreSQL package omits the SQLite primary. Both backends attach the
// same reservation journal before any read or write on a supervised poll.
import { openRecordingStore } from "../../remote/format2/store.ts";
import type { PollBackend } from "./poll-recording.ts";

export function sqlitePollBackend(path: string, nowSeconds?: () => number): PollBackend {
  return {
    writer: "supervisor",
    open: (pins, history, binding) => openRecordingStore(path, pins, history, nowSeconds, binding),
    reopen: (pins, binding) => openRecordingStore(path, pins, undefined, nowSeconds, binding),
  };
}
