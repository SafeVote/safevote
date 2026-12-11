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

function field(packet: Buffer, offset: number) {
  const start = offset + 4;
  const end = start + packet.readUInt32BE(offset);
  if (end > packet.length) throw Error("invalid-wire");
  return packet.subarray(start, end);
}

// Locate a candidate only. SVA1 starts with the framed SVD1 after its
// four header words. The fourth field after the five SVD1 header words is
// the note. Lean must reconstruct the entire supplied packet byte for byte.
function readWitness(path: string, fromHistory: boolean) {
  const limit = 1024 * 1024;
  if (!fromHistory) return { note: readBoundedFile(path, limit) };
  const history = readBoundedFile(path, historyLimit);
  const rules = field(history, 16);
  let offset = 20;
  for (let i = 0; i < 3; i++) offset += 4 + field(rules, offset).length;
  const note = field(rules, offset);
  if (!note.length || note.length > limit) throw Error("invalid-wire");
  return { note, history };
}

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
  const review = args[count] === "--clock-review";
  const journal = args[count] === "--reservation" ? args[count + 1] : undefined;
  const signer = journal && args[count + 2] === "--signer" ? args[count + 3] : undefined;
  const next = count + (journal ? 2 : 0) + (signer ? 2 : 0);
  const fromHistory = args[next] === "--witness-history";
  const witness =
    journal && (args[next] === "--witness" || fromHistory) ? args[next + 1] : undefined;
  const pin = /^[0-9a-f]{64}$/;
  if (
    args.length !== next + (review ? 1 : witness ? 2 : 0) ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    !opening ||
    primary === undefined ||
    (needsPath && !primary) ||
    !retained
  ) {
    console.error(
      "Usage: " +
        usage +
        " [--clock-review | --reservation JOURNAL [--signer SIGNER] [--witness NOTE | --witness-history HISTORY]]",
    );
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
    const kept = await readRetainedSnapshot(
      retained,
      pins,
      journal || review ? initial : undefined,
    );
    const report = await compareRecovery(pins, current, kept);
    if (review) {
      if (
        report.history !== "identical" ||
        report.clock !== "retained-ahead" ||
        current.pending ||
        current.frozen ||
        kept.frozen ||
        current.stages.length
      )
        throw Error("clock-mismatch");
      Object.assign(report, {
        clockReview: { primaryHigh: current.high, retainedHigh: kept.high },
      });
    }
    if (journal) {
      if (!copy || report.history !== "identical" || current.frozen || kept.frozen)
        throw Error("custody-mismatch");
      const reservation = await compareReservation(
        journal,
        pins,
        current,
        copy,
        signer ? { path: signer, opening: initial } : undefined,
        witness ? readWitness(witness, fromHistory) : undefined,
      );
      Object.assign(report, { reservation });
    }
    process.stdout.once("error", fail);
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch {
    fail();
  }
}
