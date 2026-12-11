// Compare stopped copies only. A successful comparison cannot identify the
// authoritative copy, authorize a writer, or repair either input.
import type { PendingCopy } from "../remote/format2/primary-snapshot.ts";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { historyLimit } from "../remote/format2/prefix-delta.ts";
import { compareRecovery, type PrimarySnapshot } from "../remote/format2/recovery-snapshot.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { compareReservation } from "./compare-reservation.ts";
import { readBoundedFile } from "./read-bounded-file.ts";

type ReadPrimary = (
  name: string,
  pins: Pins,
  opening: Buffer,
  capture?: (copy: PendingCopy) => void,
) => Promise<PrimarySnapshot>;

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
  const count = needsPath ? 5 : 4;
  const journal = args[count] === "--reservation" ? args[count + 1] : undefined;
  const signer = journal && args[count + 2] === "--signer" ? args[count + 3] : undefined;
  const pin = /^[0-9a-f]{64}$/;
  if (
    args.length !== count + (journal ? 2 : 0) + (signer ? 2 : 0) ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    !opening ||
    primary === undefined ||
    (needsPath && !primary) ||
    !retained
  ) {
    console.error("Usage: " + usage + " [--reservation JOURNAL [--signer SIGNER]]");
    console.error("Read-only comparison of stopped copies. Authority unknown. No restore.");
    process.exitCode = 1;
    return;
  }
  try {
    const pins = { definition, election };
    const initial = readBoundedFile(opening, historyLimit);
    let copy: PendingCopy | undefined;
    const current = await readPrimary(
      primary,
      pins,
      initial,
      journal
        ? (value) => {
            copy = value;
          }
        : undefined,
    );
    const kept = await readRetainedSnapshot(retained, pins, journal ? initial : undefined);
    const report = await compareRecovery(pins, current, kept);
    if (journal) {
      if (!copy || report.history !== "identical" || current.frozen || kept.frozen)
        throw Error("custody-mismatch");
      const reservation = await compareReservation(
        journal,
        pins,
        current,
        copy,
        signer ? { path: signer, opening: initial } : undefined,
      );
      Object.assign(report, { reservation });
    }
    process.stdout.once("error", fail);
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch {
    fail();
  }
}
