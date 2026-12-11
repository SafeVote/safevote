// Two independent recorder sessions race for one revision. A third session
// observes committed slots with the same tenant permissions as the writers.
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Slot } from "../../remote/format2/persistence.ts";
import { replayGuardedRivals } from "../../specs/mbt/guarded-revision-rival.ts";
import { replayRevisionRival, rivalCases } from "../../specs/mbt/revision-rival-runner.ts";
import { openPostgresRecordingStore, grantFormat2 } from "./format2.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const guarded = "sv_guarded_rivals";
const owner = connect("sv_owner");
const tenant = (id: string) => `sv_revision_rival_${id}`;
try {
  await install(owner, ...rivalCases.map(({ id }) => tenant(id)));
  await owner.query("CREATE ROLE sv_guarded_rivals LOGIN");
  await grantFormat2(owner, guarded, "guarded");
} finally {
  await owner.end();
}

await replayRevisionRival("PostgreSQL", async (pins, initial, id) => {
  const role = tenant(id);
  const reader = connect(role);
  const writers: ReturnType<typeof connect>[] = [];
  const stores: RecordingStore[] = [];
  async function open(history?: Buffer) {
    const pool = connect(role);
    writers.push(pool);
    const store = await openPostgresRecordingStore(pool, pins, history);
    stores.push(store);
    return store;
  }
  async function stopWriters() {
    for (const store of stores.splice(0)) store.close();
    await Promise.all(writers.splice(0).map((pool) => pool.end()));
  }
  async function close() {
    await Promise.all([stopWriters(), reader.end()]);
  }
  try {
    return {
      first: await open(initial),
      second: await open(),
      async reopen() {
        await stopWriters();
        return open();
      },
      async slots() {
        const { rows } = await reader.query<Slot>(
          `SELECT position,payload,credential,note FROM sv_format2.slots
           WHERE tenant=session_user AND definition=$1 AND code=$2 ORDER BY position`,
          [pins.definition, pins.election],
        );
        return rows;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
});

await replayGuardedRivals("PostgreSQL", socket, () => {
  const pool = connect(guarded);
  return {
    writer: guarded,
    open: (pins, initial, binding) => openPostgresRecordingStore(pool, pins, initial, binding),
    reopen: (pins, binding) => openPostgresRecordingStore(pool, pins, undefined, binding),
    async slots(pins) {
      const { rows } = await pool.query<Slot>(
        `SELECT position,payload,credential,note FROM sv_format2.slots
         WHERE tenant=session_user AND definition=$1 AND code=$2 ORDER BY position`,
        [pins.definition, pins.election],
      );
      return rows;
    },
    disconnect: () => pool.end(),
  };
});
