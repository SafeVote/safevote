// Only the poll supervisor dies. The disposable server stays live, so a
// separate tenant connection can observe exactly what committed before exit.
import type { Slot } from "../../remote/format2/persistence.ts";
import { revisionCrashes } from "../../tests/test_revision_rival_crash.ts";
import { grantFormat2 } from "./format2.ts";
import { connectPollStore } from "./poll-store.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const role = "sv_poll";
Object.assign(process.env, {
  SV_POLL_USER: role,
  SV_POLL_DATABASE: "postgres",
  SV_POLL_SOCKET: socket,
});
const args = process.argv.slice(3);
if (!args.length) {
  const owner = connect("sv_owner");
  try {
    await install(owner);
    await owner.query("CREATE ROLE sv_poll LOGIN");
    await grantFormat2(owner, role, "guarded");
  } finally {
    await owner.end();
  }
}

await revisionCrashes("PostgreSQL", args, async () => {
  const backend = await connectPollStore();
  return {
    ...backend,
    async observe(pins) {
      const reader = connect(role);
      const parameters = [pins.definition, pins.election];
      try {
        const slots = await reader.query<Slot>(
          `SELECT position,payload,credential,note FROM sv_format2.slots
           WHERE tenant=session_user AND definition=$1 AND code=$2 ORDER BY position`,
          parameters,
        );
        const histories = await reader.query<{ history: Buffer }>(
          `SELECT history FROM sv_format2.history
           WHERE tenant=session_user AND definition=$1 AND code=$2 ORDER BY size`,
          parameters,
        );
        return { slots: slots.rows, histories: histories.rows.map((row) => row.history) };
      } finally {
        await reader.end();
      }
    },
  };
});
