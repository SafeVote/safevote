// Synthetic poll writer. The trusted migration owner installs 002_format2.sql
// separately. Every new physical connection must have the tenant's own login
// and the exact read / function-only grants of a guarded poll.
import { Pool } from "pg";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../../remote/format2/custody-dispatch.ts";
import type { Pins } from "../../remote/format2/recording.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { checkPollLogin, checkWriterGrants, pollConfig } from "./poll-config.ts";
import { replayGuardedPoll } from "./replay.ts";

// Both the supervisor and the stopped acknowledgment command require the
// original guarded writer. The command uses the same checks without opening a live recorder.
export function pollWriterPool(): { writer: string; pool: Pool } {
  const config = pollConfig();
  const pool = new Pool({
    ...config,
    // pg-pool waits for this promise before admitting each connection.
    async onConnect(client) {
      await checkPollLogin(client, config.user, config.database);
      await checkWriterGrants(client, config.user, "guarded");
    },
  });
  // pg removes a disconnected idle client. Its replacement is checked again.
  pool.on("error", () => {});
  return { writer: config.user, pool };
}

export async function connectPollStore(): Promise<{
  readonly writer: string;
  open: (pins: Pins, history: Buffer, binding: CustodyBinding) => Promise<RecordingStore>;
  reopen: (pins: Pins, binding: CustodyBinding) => Promise<RecordingStore>;
  replay: (pins: Pins, retainedPath: string) => Promise<Buffer>;
  close: () => Promise<void>;
}> {
  const { writer, pool } = pollWriterPool();
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= pool.end());
  try {
    (await pool.connect()).release();
  } catch {
    await close();
    throw Error("invalid-poll-login");
  }
  // Never let a missing JS argument select the low-level ordinary path.
  function checked(binding: CustodyBinding): CustodyBinding {
    const copy = { ...binding };
    if (copy.writer !== writer) throw Error("custody-mismatch");
    return copy;
  }
  return {
    writer,
    async open(pins, history, binding) {
      if (closing) throw Error("store-closed");
      if (!Buffer.isBuffer(history)) throw Error("missing-history");
      return openPostgresRecordingStore(pool, pins, history, checked(binding));
    },
    async reopen(pins, binding) {
      if (closing) throw Error("store-closed");
      return openPostgresRecordingStore(pool, pins, undefined, checked(binding));
    },
    async replay(pins, retainedPath) {
      if (closing) throw Error("store-closed");
      return replayGuardedPoll(pool, pins, retainedPath, writer);
    },
    close,
  };
}
