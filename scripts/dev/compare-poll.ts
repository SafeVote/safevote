import { readPrimary } from "../../remote/format2/sqlite-snapshot.ts";
import { comparePoll } from "../compare-poll.ts";

await comparePoll(
  "node scripts/dev/compare-poll.ts DEFINITION ELECTION OPENING PRIMARY RETAINED",
  readPrimary,
);
