// Explicit stopped rehearsal only. The two numeric arguments describe
// prior observations. Neither can set the time sampled by the recorder.
import { dirname } from "node:path";
import { requireNoLaterSigner } from "../remote/format2/admission-files.ts";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import { historyLimit } from "../remote/format2/prefix-delta.ts";
import type { Pins } from "../remote/format2/recording.ts";
import type { ClockRepair } from "../remote/format2/recover-clock.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { readBoundedFile } from "./read-bounded-file.ts";
import { stoppedPollFiles } from "./stopped-poll.ts";

type Repair = (
  pins: Pins,
  authority: SQLiteCustody,
  prefix: PrefixStore,
  expected: ClockRepair,
  primary: string,
) => Promise<void>;

function second(text: string | undefined): number {
  if (!text || !/^(0|[1-9][0-9]{0,15})$/.test(text)) return NaN;
  return Number(text);
}

function fail() {
  console.error(
    "Clock repair unconfirmed. Keep the poll stopped and preserve every original store.",
  );
  process.exitCode = 1;
}

export async function repairClockCommand(
  backend: "sqlite" | "postgres",
  repair: Repair,
): Promise<void> {
  const args = process.argv.slice(2);
  const [definition, election, file, path, reservationId, historyDigest, prior, kept, confirm] =
    args;
  const primaryHigh = second(prior);
  const retainedHigh = second(kept);
  const pin = /^[0-9a-f]{64}$/;
  if (
    args.length !== 9 ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    !file ||
    !path ||
    !reservationId ||
    !pin.test(reservationId) ||
    !historyDigest ||
    !pin.test(historyDigest) ||
    !Number.isSafeInteger(primaryHigh) ||
    !Number.isSafeInteger(retainedHigh) ||
    primaryHigh >= retainedHigh ||
    confirm !== "--confirm"
  ) {
    const dir = backend === "sqlite" ? "scripts/dev" : "deploy/postgres";
    console.error(
      "Usage: node " +
        dir +
        "/repair-clock.ts DEFINITION ELECTION OPENING PREFIX RESERVATION_ID HISTORY_SHA256 PRIMARY_HIGH RETAINED_HIGH --confirm",
    );
    process.exitCode = 2;
    return;
  }
  process.umask(0o077);
  try {
    const pins = { definition, election };
    const opening = readBoundedFile(file, historyLimit);
    const { primary, journal } = stoppedPollFiles(backend, path);
    const authority = openSqliteCustody(journal, pins);
    try {
      if (authority.id !== reservationId) throw Error();
      const custody = authority.snapshot();
      requireNoLaterSigner(dirname(path), custody.head.size);
      const prefix = await openPrefix(path, pins);
      try {
        await repair(
          pins,
          authority,
          prefix,
          {
            opening,
            reservationId,
            custody,
            historyDigest,
            primaryHigh,
            retainedHigh,
          },
          primary,
        );
      } finally {
        prefix.close();
      }
    } finally {
      authority.close();
    }
    process.stdout.once("error", fail);
    console.log("Clock repair verified. Keep the poll stopped for review.");
  } catch {
    fail();
  }
}
