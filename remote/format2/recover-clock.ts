// Explicit repair for a stopped supervised recorder. Only the primary may
// lag. Neither the submitted times nor the retained clock supply "now".
import { createHash } from "node:crypto";
import { checkCustodyId, witnessWinner, type CustodyBinding } from "./custody-dispatch.ts";
import type { Slot, Transaction } from "./persistence.ts";
import type { PrefixStore } from "./prefix.ts";
import { checkRecording, checkReissue, verifiedWindowHead, type Pins } from "./recording.ts";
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
  readonly primaryHigh: number;
  readonly retainedHigh: number;
}

interface Locked {
  tx: Pick<Transaction, "first" | "at" | "latest" | "pending" | "frozen" | "observeWindow">;
  slot: (position: number) => Promise<Slot | undefined>;
  high: () => Promise<number>;
}
type Window = NonNullable<Awaited<ReturnType<typeof verifiedWindowHead>>["window"]>;
type Lock = (
  pins: Pins,
  binding: CustodyBinding,
  window: Window,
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
  expected: ClockRepair,
  lock: Lock,
): Promise<void> {
  const pins = { ...trusted };
  const { writer, authority } = custody;
  const binding = { writer, authority };
  const { reservationId, primaryHigh, retainedHigh, historyDigest } = expected;
  const prior = copyCustody(expected.custody);
  match(
    Buffer.isBuffer(expected.opening) &&
      expected.opening.length > 0 &&
      expected.opening.length <= 16777216,
  );
  const opening = Buffer.from(expected.opening);
  clock(
    Number.isSafeInteger(primaryHigh) &&
      primaryHigh >= 0 &&
      Number.isSafeInteger(retainedHigh) &&
      primaryHigh < retainedHigh,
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
  clock(window && (!count || primaryHigh >= window.opens));
  match(first.size + count === prior.head.size);
  await lock(pins, binding, window, async ({ tx, slot, high }) => {
    current();
    match(!(await tx.pending()) && !(await tx.frozen()));
    const start = await high();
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
        const checked = credential.length
          ? await checkReissue(
              pins,
              previous.history,
              Buffer.from(payload),
              Buffer.from(credential),
              Buffer.from(note),
            )
          : await checkRecording(pins, previous.history, Buffer.from(payload), Buffer.from(note));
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
      saved.size === latest.size &&
        saved.root === latest.root &&
        saved.history.equals(latest.history),
    );
    clock(saved.high !== null && !saved.frozen);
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
}
