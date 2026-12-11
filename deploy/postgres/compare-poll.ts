// Offline inspection uses the tenant login and a stopped copy of the
// retained history. It never connects as the provisioning owner.
import { Pool } from "pg";
import { comparePoll } from "../../scripts/compare-poll.ts";
import { checkReaderLogin, pollConfig } from "./poll-config.ts";
import { readPrimary } from "./recovery-snapshot.ts";

await comparePoll(
  "node deploy/postgres/compare-poll.ts DEFINITION ELECTION OPENING RETAINED",
  async (_name, pins, opening, capture) => {
    const config = pollConfig();
    const pool = new Pool({
      ...config,
      options: config.options + " -c default_transaction_read_only=on",
      async onConnect(client) {
        await checkReaderLogin(client, config.user, config.database);
      },
    });
    pool.on("error", () => {});
    try {
      return await readPrimary(pool, pins, opening, capture);
    } finally {
      await pool.end();
    }
  },
  false,
);
