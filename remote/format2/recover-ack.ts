// Stopped, guarded recorder only. The adapter locks the original primary
// and checks its identity, physical row sequence and absence of close state.
// This operation has no witness, append, freeze, release or promotion port.
import { checkCustodyId, witnessWinner, type CustodyBinding } from "./custody-dispatch.ts";
import type { Persistence, Snapshot, Transaction } from "./persistence.ts";
import type { PrefixStore } from "./prefix.ts";
import {
  activeHead,
  type ActiveSchedule,
  checkReserved,
  verifiedWindowHead,
  verifyAdmissionPrefix,
  type Head,
  type Pins,
} from "./recording.ts";
import {
  advanceCustody,
  checkCustody,
  completed,
  copyCustody,
  sameCustody,
  sameWinner,
  type CustodyState,
} from "./reservation-custody.ts";

type Evidence = Head & { history: Buffer };
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}
function same(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}
function exact(a: Evidence, b: Snapshot) {
  return same(a, b) && a.history.equals(b.history);
}
function copy(row: Snapshot): Evidence {
  const { size, root, history } = row;
  if (!(history instanceof Uint8Array) || !history.length || history.length > 16 * 1024 * 1024)
    throw Error("damaged-history");
  return { size, root, history: Buffer.from(history) };
}

/** A retry must name the original pending custody snapshot, including its
 * retained winner. A settled snapshot cannot initiate recovery.
 * Independently retain the exact extension before changing custody. */
export async function recoverAcknowledgment(
  db: Persistence,
  trusted: Pins,
  binding: CustodyBinding,
  prefix: PrefixStore,
  expected: CustodyState,
  installed?: ActiveSchedule,
): Promise<void> {
  const pins = { ...trusted };
  const { writer, authority } = binding;
  const bound = { writer, authority };
  const id = authority.id;
  const prior = copyCustody(expected);
  const { pending: reservation, winner } = prior;
  requireMatch(reservation && winner);
  checkCustody(prior, pins, writer, prior.head, reservation);
  const { position, payload, credential } = reservation;
  const clock = prefix.retainClock?.bind(prefix);
  const confirm = prefix.confirmPrevious?.bind(prefix);
  if (!confirm) throw Error("stale-prefix");

  function current() {
    checkCustodyId(id, bound);
    const state = copyCustody(authority.snapshot());
    if (authority.closeBinding) requireMatch(authority.closeBinding() === null);
    checkCustodyId(id, bound);
    return state;
  }
  const initial = current();
  // A read-only inspection under each new primary lock must see the same
  // high-water mark. No time is sampled or advanced by recovery.
  let high: number | undefined;
  function locked<T>(work: (tx: Transaction) => Promise<T>) {
    let compared = false;
    return db.atomic(
      async (tx) => {
        if (compared !== !!clock) throw Error("stale-prefix");
        return work(tx);
      },
      async (before, next) => {
        if (
          !clock ||
          compared ||
          !Number.isSafeInteger(before) ||
          before < 0 ||
          before !== next ||
          (high !== undefined && high !== before)
        )
          throw Error("stale-prefix");
        await clock(before, before);
        high = before;
        compared = true;
      },
    );
  }

  async function read(tx: Transaction) {
    requireMatch(!(await tx.pending()) && !(await tx.frozen()));
    const first = await tx.first();
    const before = await tx.at(position);
    const after = await tx.latest();
    const slot = await tx.existing(Buffer.from(payload), Buffer.from(credential));
    requireMatch(
      first.size === position - completed(prior) &&
        before &&
        same(before, prior.head) &&
        after.size === position + 1 &&
        slot &&
        slot.position === position &&
        payload.equals(slot.payload) &&
        credential.equals(slot.credential) &&
        slot.note &&
        slot.note.length > 0 &&
        slot.note.length <= 1048576,
    );
    requireMatch(sameCustody(current(), initial));
    return {
      first: copy(first),
      before: copy(before),
      after: copy(after),
      note: Buffer.from(slot.note),
    };
  }
  const { first, before, after, note } = await locked(read);
  // A different valid signature can give a coherent slot and history at
  // the same root. Bind both snapshots and the note before even a lost-ACK
  // retry, then recheck these exact bytes under each subsequent lock.
  requireMatch(sameWinner(winner, witnessWinner(before, note, after)));
  const action = {
    kind: "acknowledge",
    reservation,
    head: { size: after.size, root: after.root },
  } as const;
  const acknowledged = advanceCustody(prior, action);
  const done = sameCustody(initial, acknowledged);
  requireMatch(done || sameCustody(initial, prior));

  // Rebuild the *exact* witnessed bytes from the independent request. A
  // matching size or root alone cannot establish which slot was committed.
  if (installed) {
    if (!prefix.pinInstallation) throw Error("stale-prefix");
    prefix.pinInstallation(installed);
    await prefix.state();
  }
  const verified = installed
    ? { ...(await activeHead(pins, installed, before.history)), window: installed }
    : await verifiedWindowHead(pins, before.history);
  requireMatch(same(verified, before));
  if (verified.window ? high === undefined || high < verified.window.opens : high !== undefined)
    throw Error("stale-prefix");
  if (first.size === position) requireMatch(exact(first, before));
  else {
    const link = await verifyAdmissionPrefix(pins, first.history, before.history);
    requireMatch(same(link.prior, first) && same(link, before));
  }
  const result = await checkReserved(
    pins,
    before.history,
    payload,
    credential,
    note,
    false,
    installed,
  );
  requireMatch(
    result.position === position &&
      result.root === after.root &&
      result.history.equals(after.history),
  );

  async function recheck(tx: Transaction) {
    // Reading the retained tip can await an external revalidation. Check
    // the same saved clock again after it, before either independent write.
    if (clock) {
      if (high === undefined) throw Error("stale-prefix");
      await clock(high, high);
    }
    const rows = await read(tx);
    requireMatch(
      exact(first, rows.first) &&
        exact(before, rows.before) &&
        exact(after, rows.after) &&
        note.equals(rows.note),
    );
  }
  async function retainedTip() {
    const saved = await prefix.state();
    if (typeof saved.frozen !== "boolean" || saved.frozen) throw Error("stale-prefix");
    return copy(saved);
  }
  await locked(async (tx) => {
    const retained = await retainedTip();
    await recheck(tx);
    if (exact(after, retained)) return;
    if (done || !exact(before, retained)) throw Error("stale-prefix");
    const tip = await prefix.retain(Buffer.from(after.history));
    if (!same(tip, after)) throw Error("stale-prefix");
  });

  // Even after an interrupted retain or lost acknowledgment reply, demand
  // both retained rows, including the predecessor's original witness note.
  await locked(async (tx) => {
    if (!exact(after, await retainedTip())) throw Error("stale-prefix");
    await recheck(tx);
    confirm(copy(before), copy(after));
    requireMatch(sameCustody(current(), initial));
    if (!done) {
      const saved = authority.change(prior, action);
      requireMatch(sameCustody(saved, acknowledged) && sameCustody(current(), acknowledged));
    }
  });
}
