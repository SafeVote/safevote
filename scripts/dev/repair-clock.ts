import { recoverSQLiteClock } from "../../remote/format2/store.ts";
import { repairClockCommand } from "../repair-clock.ts";

await repairClockCommand("sqlite", (pins, authority, prefix, expected, primary) =>
  recoverSQLiteClock(primary, pins, { writer: "supervisor", authority }, prefix, expected),
);
