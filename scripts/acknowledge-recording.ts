// Stopped test polls only. An operator must authenticate the current copies
// and choose the original backend before running.
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import type { Pins } from "../remote/format2/recording.ts";
import type { CustodyState } from "../remote/format2/reservation-custody.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { stoppedPollFiles } from "./stopped-poll.ts";

type Recover = (
  pins: Pins,
  authority: SQLiteCustody,
  prefix: PrefixStore,
  expected: CustodyState,
  primary: string,
) => Promise<void>;

function fail() {
  console.error(
    "Could not acknowledge the recording. Keep voting stopped and preserve the original stores.",
  );
  process.exitCode = 1;
}

export async function acknowledgeRecordingCommand(
  backend: "sqlite" | "postgres",
  recover: Recover,
): Promise<void> {
  const [, , definition, election, path, confirm] = process.argv;
  const pin = /^[0-9a-f]{64}$/;
  if (
    process.argv.length !== 6 ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    !path ||
    confirm !== "--confirm"
  ) {
    const dir = backend === "sqlite" ? "scripts/dev" : "deploy/postgres";
    console.error(
      "Usage: node " + dir + "/acknowledge-recording.ts DEFINITION ELECTION PREFIX --confirm",
    );
    process.exitCode = 2;
    return;
  }

  process.umask(0o077);
  try {
    const pins = { definition, election };
    const { primary, journal } = stoppedPollFiles(backend, path);
    const authority = openSqliteCustody(journal, pins);
    try {
      const expected = authority.snapshot();
      if (
        !expected.pending ||
        expected.retired.length ||
        expected.fenced ||
        expected.freeze !== "open"
      )
        throw Error();
      const prefix = await openPrefix(path, pins);
      try {
        await recover(pins, authority, prefix, expected, primary);
      } finally {
        prefix.close();
      }
    } finally {
      authority.close();
    }
    process.stdout.once("error", fail);
    console.log("Acknowledged the verified recording.");
  } catch {
    fail();
  }
}
