// Explicit repair for a stopped supervised recorder. Only the primary may
// lag. Neither the submitted times nor the retained clock supply "now".
import { createHash } from "node:crypto";
import {
  checkCustodyId,
  readInstallation,
  witnessWinner,
  type ActivationPin,
  type CustodyBinding,
} from "./custody-dispatch.ts";
import type { Slot, Transaction } from "./persistence.ts";
import type { PrefixStore } from "./prefix.ts";
import {
  checkReserved,
  isSchedulePayload,
  verifiedWindowHead,
  type ActiveSchedule,
  type Pins,
} from "./recording.ts";
import {
  checkCustody,
  checkWinnerHistory,
  completed,
  copyCustody,
  sameCustody,
  sameWinner,
  type CustodyState,
} from "./reservation-custody.ts";

export interface ClockRepair {
  readonly opening: Buffer;
  readonly reservationId: string;
  readonly custody: CustodyState;
  readonly historyDigest: string;
  readonly activation?: ActivationPin;
  readonly primaryHigh: number;
  readonly retainedHigh: number;
}

export interface ClockReview extends Omit<ClockRepair, "primaryHigh" | "retainedHigh"> {
  readonly review: (primaryHigh: number, retainedHigh: number) => void;
}
type Installation = (
  tx: Pick<Transaction, "at" | "slotAt">,
  marker: ActivationPin | undefined,
) => Promise<ActiveSchedule | undefined>;

interface Locked {
  tx: Pick<Transaction, "first" | "at" | "latest" | "pending" | "frozen" | "observeWindow">;
  slot: (position: number) => Promise<Slot | undefined>;
  installed: ActiveSchedule | undefined;
  high: () => Promise<number>;
}
type Window = NonNullable<Awaited<ReturnType<typeof verifiedWindowHead>>["window"]>;
type Lock = (
  pins: Pins,
  binding: CustodyBinding,
  window: Window,
  installation: Installation,
  run: (db: Locked) => Promise<void>,
) => Promise<void>;

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}
function clock(ok: unknown): asserts ok {
  if (!ok) throw Error("stale-prefix");
}

// The adapter must hold the active primary election lock throughout, check
// physical continuity from the opening and reject pending or close rows.
export async function recoverClock(
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: ClockRepair | ClockReview,
  lock: Lock,
): Promise<void> {
  const pins = { ...trusted };
  const { writer, authority } = custody;
  const binding = { writer, authority };
  const { reservationId, historyDigest } = expected;
  const check =
    "review" in expected
      ? ({ review: expected.review } as const)
      : ({ primaryHigh: expected.primaryHigh, retainedHigh: expected.retainedHigh } as const);
  const pin = expected.activation && { ...expected.activation };
  if (
    expected.activation !== undefined &&
    (!pin ||
      !Number.isSafeInteger(pin.size) ||
      pin.size < 2 ||
      pin.size > 256 ||
      typeof pin.digest !== "string" ||
      !/^[0-9a-f]{64}$/.test(pin.digest))
  )
    throw Error("schedule-mismatch");
  if ("review" in expected) match(typeof expected.review === "function");
  let reviewed: [number, number] | undefined;
  const prior = copyCustody(expected.custody);
  match(
    Buffer.isBuffer(expected.opening) &&
      expected.opening.length > 0 &&
      expected.opening.length <= 16777216,
  );
  const opening = Buffer.from(expected.opening);
  if (!check.review)
    clock(
      Number.isSafeInteger(check.primaryHigh) &&
        check.primaryHigh >= 0 &&
        Number.isSafeInteger(check.retainedHigh) &&
        check.primaryHigh < check.retainedHigh,
    );
  checkCustody(prior, pins, writer, prior.head, null);
  const count = completed(prior);
  match(!prior.retired.length && !prior.signer && (count > 0 || !prior.winner));
  checkWinnerHistory(prior, historyDigest);
  function current() {
    checkCustodyId(reservationId, binding);
    match(sameCustody(authority.snapshot(), prior) && authority.closeBinding?.() === null);
    checkCustodyId(reservationId, binding);
  }
  current();
  const review = prefix.reviewOpen?.bind(prefix);
  const confirm = prefix.confirmOpen?.bind(prefix);
  const retain = prefix.retainClock?.bind(prefix);
  clock(review && confirm && retain);
  const first = await verifiedWindowHead(pins, opening);
  const { window } = first;
  clock(window);
  match(first.size + count === prior.head.size);
  const installation: Installation = async (tx, marker) => {
    if (marker?.size !== pin?.size || marker?.digest !== pin?.digest)
      throw Error("schedule-mismatch");
    if (!marker) return undefined;
    const installed = await readInstallation(pins, tx, marker);
    match(installed.opens === window.opens && installed.oldCloses === window.closes);
    return installed;
  };
  await lock(pins, binding, window, installation, async ({ tx, slot, high, installed }) => {
    current();
    match(!(await tx.pending()) && !(await tx.frozen()));
    const start = await high();
    clock(!count || (start >= window.opens && (check.review || check.primaryHigh >= window.opens)));
    const origin = await tx.first();
    match(
      origin.size === first.size && origin.root === first.root && opening.equals(origin.history),
    );
    const latest = await tx.latest();
    match(
      latest.size === prior.head.size &&
        latest.root === prior.head.root &&
        createHash("sha256").update(latest.history).digest("hex") === historyDigest,
    );
    let previous: Awaited<ReturnType<PrefixStore["read"]>> | undefined;
    // Check every physical history and reconstruct each signed transition.
    // Matching roots alone cannot distinguish alternate witness signatures.
    let found = !installed;
    const saved = await review(opening, async (row) => {
      const primary = await tx.at(row.size);
      match(primary && primary.root === row.root && row.history.equals(primary.history));
      if (!previous) {
        match(row.history.equals(opening));
      } else {
        const position = previous.size;
        const entry = await slot(position);
        match(row.size === position + 1 && entry?.position === position && entry.note);
        const { payload, credential, note } = entry;
        const atInstall = installed?.size === row.size;
        match(atInstall === (!!credential.length && isSchedulePayload(Buffer.from(payload))));
        if (atInstall) {
          match(installed && row.root === installed.root && installed.history.equals(row.history));
          found = true;
        }
        const checked = await checkReserved(
          pins,
          previous.history,
          Buffer.from(payload),
          Buffer.from(credential),
          Buffer.from(note),
          false,
          installed && previous.size >= installed.size ? installed : undefined,
        );
        match(
          checked.position === position &&
            checked.root === row.root &&
            checked.history.equals(row.history),
        );
        if (row.size === latest.size)
          match(prior.winner && sameWinner(prior.winner, witnessWinner(previous, note, row)));
      }
      previous = row;
    });
    match(
      found &&
        saved.size === latest.size &&
        saved.root === latest.root &&
        saved.history.equals(latest.history),
    );
    clock(saved.high !== null && !saved.frozen);
    if (check.review) {
      clock(start < saved.high);
      current();
      confirm(saved);
      await retain(saved.high, saved.high, saved);
      clock((await high()) === start);
      current();
      confirm(saved);
      reviewed = [start, saved.high];
      return;
    }
    const { primaryHigh, retainedHigh } = check;
    const done = start === saved.high && start >= retainedHigh;
    clock(done || (start === primaryHigh && saved.high === retainedHigh));
    // A lost reply can only recheck. A second interruption that moved just
    // the retained floor requires renewed review of that different gap.
    if (!done) await tx.observeWindow("reserve", false);
    const after = await high();
    clock(Number.isSafeInteger(after) && after >= saved.high && (!done || after === start));
    current();
    confirm(saved);
    await retain(saved.high, after, saved);
    clock((await high()) === after);
    confirm(saved);
    current();
  });
  if (reviewed && check.review) check.review(...reviewed);
}
