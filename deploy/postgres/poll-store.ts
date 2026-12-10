// Synthetic poll writer. The trusted migration owner installs 002_format2.sql
// separately. Every new physical connection must have the tenant's own login
// and the read / function-only grants from grantFormat2.
import { Pool } from "pg";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Pins } from "../../remote/format2/recording.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { checkPollLogin, checkWriterGrants, pollConfig } from "./poll-config.ts";
import { replayPoll } from "./replay.ts";

export async function connectPollStore(): Promise<{
  open: (pins: Pins, history: Buffer) => Promise<RecordingStore>;
  reopen: (pins: Pins) => Promise<RecordingStore>;
  replay: (pins: Pins, retained: Buffer) => Promise<Buffer>;
  close: () => Promise<void>;
}> {
  const config = pollConfig();
  const pool = new Pool({
    ...config,
    // pg-pool waits for this promise before admitting each connection.
    async onConnect(client) {
      await checkPollLogin(client, config.user, config.database);
      await checkWriterGrants(client, config.user);
    },
  });
  // pg removes a disconnected idle client. Its replacement is checked again.
  pool.on("error", () => {});
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= pool.end());
  try {
    (await pool.connect()).release();
  } catch {
    await close();
    throw Error("invalid-poll-login");
  }
  return {
    async open(pins, history) {
      if (closing) throw Error("store-closed");
      if (!Buffer.isBuffer(history)) throw Error("missing-history");
      return openPostgresRecordingStore(pool, pins, history);
    },
    async reopen(pins) {
      if (closing) throw Error("store-closed");
      return openPostgresRecordingStore(pool, pins);
    },
    async replay(pins, retained) {
      if (closing) throw Error("store-closed");
      return replayPoll(pool, pins, retained);
    },
    close,
  };
}
