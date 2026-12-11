// Stopped test polls only. An operator must authenticate the current copies
// and choose the original backend before running.
import { lstatSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import type { Pins } from "../remote/format2/recording.ts";
import type { CustodyState } from "../remote/format2/reservation-custody.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { privateFolderSync } from "../remote/private-folder.ts";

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
    const folder = dirname(path);
    const owner = privateFolderSync(folder);
    const primary = join(folder, "test.sqlite");
    const journal = join(folder, "reservation.sqlite");
    if (
      basename(path) !== "prefix.sqlite" ||
      lstatSync(join(folder, "close.sqlite"), { throwIfNoEntry: false })
    )
      throw Error();
    // Check the entire set before opening any writable SQLite handle.
    for (const file of backend === "sqlite" ? [primary, journal, path] : [journal, path]) {
      stoppedSQLite(file);
      const info = lstatSync(file, { bigint: true });
      if (info.uid !== owner.uid || info.nlink !== 1n || info.mode & 0o077n) throw Error();
    }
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
