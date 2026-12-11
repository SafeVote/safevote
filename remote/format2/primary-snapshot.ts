// Common checks on detached rows from a stopped synthetic primary. No slot
// bytes or journal replies enter the public snapshot. Their presence alone
// cannot attest what a signer issued or rule out a later reservation.
import { verifiedWindowHead, verifyAdmissionPrefix, type Head, type Pins } from "./recording.ts";
import type { PrimarySnapshot } from "./recovery-snapshot.ts";

type Window = Awaited<ReturnType<typeof verifiedWindowHead>>["window"];
type Entry = Head & { history: Buffer };
// Only the explicit stopped-reservation check requests these private fields.
// Keep them off the ordinary snapshot and all serialized reports.
export interface PendingCopy {
  id: string;
  writer: string;
  openingSize: number;
  slot: { position: number; payload: Uint8Array; credential: Uint8Array } | undefined;
}

export interface PrimaryRows {
  first: Entry;
  latest: Entry;
  histories: number;
  slots: { position: number; pending: boolean }[];
  frozen: Head | undefined;
  stages: string[];
  // PostgreSQL also stores a projection of the signed schedule. Check it
  // when decoding the int8 high-water mark, after releasing the connection.
  high: number | ((window: Window) => number);
}

export const primaryStages: readonly string[] = Object.freeze([
  "freeze",
  "voting",
  "canvass",
  "close-witness",
  "guardians",
  "counts",
  "count-witness",
]);

function same(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}

export async function verifyPrimary(
  pins: Pins,
  opening: Buffer,
  rows: PrimaryRows,
): Promise<PrimarySnapshot> {
  const { first, latest, frozen, slots, stages } = rows;
  if (!Buffer.isBuffer(first.history) || !Buffer.isBuffer(latest.history))
    throw Error("damaged-history");
  if (!opening.equals(first.history)) throw Error("wrong-opening");
  const initial = await verifiedWindowHead(pins, opening);
  const tip = opening.equals(latest.history)
    ? initial
    : await verifiedWindowHead(pins, latest.history);
  if (
    !same(first, initial) ||
    !same(latest, tip) ||
    initial.window?.opens !== tip.window?.opens ||
    initial.window?.closes !== tip.window?.closes ||
    rows.histories !== latest.size - first.size + 1 ||
    (frozen && !same(frozen, latest))
  )
    throw Error("damaged-history");
  if (initial !== tip) {
    const link = await verifyAdmissionPrefix(pins, opening, latest.history);
    if (!same(link.prior, first) || !same(link, latest)) throw Error("damaged-history");
  }

  const completed = latest.size - first.size;
  const pending = slots.length === completed + 1;
  if (
    (!pending && slots.length !== completed) ||
    (pending && (frozen || latest.size >= 256)) ||
    slots.some((slot, i) => slot.position !== first.size + i || slot.pending !== (i === completed))
  )
    throw Error("damaged-history");

  const { window } = initial;
  const high = typeof rows.high === "number" ? rows.high : rows.high(window);
  if (
    !Number.isSafeInteger(high) ||
    high < 0 ||
    (window
      ? (slots.length > 0 && high < window.opens) || (frozen && high < window.closes)
      : high !== 0)
  )
    throw Error("damaged-history");

  // A partial close can only have saved an initial sequence of stages.
  const ordered = primaryStages.slice(0, stages.length);
  if (
    (!frozen && stages.length) ||
    stages.length !== ordered.length ||
    ordered.some((stage) => !stages.includes(stage))
  )
    throw Error("journal-corrupt");
  return {
    size: tip.size,
    root: tip.root,
    history: latest.history,
    frozen: !!frozen,
    high: window ? high : null,
    pending,
    stages: ordered,
  };
}
