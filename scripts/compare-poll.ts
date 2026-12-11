// Compare stopped copies only. A successful comparison cannot identify the
// authoritative copy, authorize a writer, or repair either input.
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { historyLimit } from "../remote/format2/prefix-delta.ts";
import { compareRecovery, type PrimarySnapshot } from "../remote/format2/recovery-snapshot.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { readBoundedFile } from "./read-bounded-file.ts";

type ReadPrimary = (name: string, pins: Pins, opening: Buffer) => Promise<PrimarySnapshot>;

function fail() {
  console.error(
    "Comparison failed. Check the pins, opening and stopped copies. Authority unknown.",
  );
  process.exitCode = 1;
}

export async function comparePoll(
  usage: string,
  readPrimary: ReadPrimary,
  needsPath = true,
): Promise<void> {
  const args = process.argv.slice(2);
  const [definition, election, opening] = args;
  const primary = needsPath ? args[3] : "";
  const retained = args[needsPath ? 4 : 3];
  const pin = /^[0-9a-f]{64}$/;
  if (
    args.length !== (needsPath ? 5 : 4) ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    !opening ||
    primary === undefined ||
    (needsPath && !primary) ||
    !retained
  ) {
    console.error("Usage: " + usage);
    console.error("Read-only comparison of stopped copies. Authority unknown. No restore.");
    process.exitCode = 1;
    return;
  }
  try {
    const pins = { definition, election };
    const initial = readBoundedFile(opening, historyLimit);
    const current = await readPrimary(primary, pins, initial);
    const kept = await readRetainedSnapshot(retained, pins);
    const report = await compareRecovery(pins, current, kept);
    process.stdout.once("error", fail);
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch {
    fail();
  }
}
