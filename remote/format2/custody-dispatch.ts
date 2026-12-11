// Custody is a separate commit domain for the supervised poll. Never infer
// a missing reservation or acknowledgement from the other database.
import type { PrefixStore } from "./prefix.ts";
import type {
  CloseBinding,
  Persistence,
  RetainClock,
  Slot,
  Snapshot,
  Transaction,
} from "./persistence.ts";
import {
  verifyAdmissionPrefix,
  verifiedWindowHead,
  type Head,
  type Pins,
  type Recording,
  type Reissued,
} from "./recording.ts";
import {
  advanceCustody,
  checkCustody,
  checkFreezeRetry,
  guardFreeze,
  guardRelease,
  guardSigning,
  initialCustody,
  sameCustody,
  type CustodyAction,
  type CustodyState,
  type Reservation,
} from "./reservation-custody.ts";

export interface CustodyBinding {
  writer: string;
  authority: {
    readonly id: string;
    snapshot(): CustodyState;
    closeBinding?(): { binding: CloseBinding; acknowledged: boolean } | null;
    bindClose?(binding: CloseBinding, acknowledged: boolean): void;
    change(prior: CustodyState, action: CustodyAction): CustodyState;
  };
}

function bindingId(binding: CustodyBinding): string {
  const authority = binding?.authority;
  const id = authority?.id;
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{64}$/.test(id) ||
    typeof authority.snapshot !== "function" ||
    typeof authority.change !== "function"
  )
    throw Error("invalid-custody");
  return id;
}

/** Only a fresh journal for this exact verified opening can seed a primary. */
export function initialCustodyId(pins: Pins, head: Head, binding?: CustodyBinding): string {
  if (binding === undefined) return "ordinary";
  const id = bindingId(binding);
  const fresh = initialCustody(pins, binding.writer, head);
  if (!sameCustody(binding.authority.snapshot(), fresh)) throw Error("custody-mismatch");
  checkCustodyId(id, binding);
  return id;
}

/** Compare under the primary lock. Absent or unknown modes are never ordinary. */
export function checkCustodyId(stored: unknown, binding?: CustodyBinding): void {
  if (stored !== (binding === undefined ? "ordinary" : bindingId(binding)))
    throw Error("custody-mismatch");
}

function request(slot: Slot): Reservation {
  if (slot.note !== null) throw Error("custody-mismatch");
  return {
    position: slot.position,
    payload: Buffer.from(slot.payload),
    credential: Buffer.from(slot.credential),
  };
}

async function observed(pins: Pins, tx: Transaction, binding: CustodyBinding) {
  const stop = await tx.frozen();
  const head = await tx.latest();
  const pending = await tx.pending();
  const prior = binding.authority.snapshot();
  if (stop && (!same(stop, head) || pending)) throw Error("custody-mismatch");
  if (prior.freeze === "intent") {
    if (pending) throw Error("custody-mismatch");
    guardFreeze(prior, pins, binding.writer, head, "intent");
  } else checkCustody(prior, pins, binding.writer, head, pending ? request(pending) : null, !!stop);
  return { head, prior, frozen: !!stop };
}

function same(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}

type Observation = Awaited<ReturnType<typeof observed>>;
type Verified = Head & { history: Buffer };

function exact(a: Verified, b: Snapshot) {
  return same(a, b) && a.history.equals(b.history);
}

/** Startup compares the two copies without observing time or exposing
 * an intake view before the separate clock has been attached. */
export async function checkCustodyStartup(
  pins: Pins,
  tx: Transaction,
  binding?: CustodyBinding,
): Promise<void> {
  if (binding === undefined) return;
  const id = bindingId(binding);
  await observed(pins, tx, binding);
  checkCustodyId(id, binding);
}

export interface CustodyDispatch {
  readonly reservationId: string;
  readonly binding: CustodyBinding;
  protect(db: Persistence, clockReady: boolean): Persistence;
  inspect(db: Persistence, prefix?: PrefixStore): Promise<{ row: Snapshot; frozen: boolean }>;
  freeze(
    db: Persistence,
    expected: Head,
    prefix: PrefixStore,
    retain: RetainClock,
  ): Promise<Verified>;
  signing(head: Head, reservation: Reservation): void;
  replay(result: Recording | Reissued, latest: Head & { history: Buffer }): Promise<void>;
  release(head: Head): void;
}

export function custodyDispatch(pins: Pins, binding: CustodyBinding): CustodyDispatch {
  const id = bindingId(binding);
  const { writer, authority } = binding;
  const bound = { writer, authority };

  function snapshot() {
    checkCustodyId(id, bound);
    const state = authority.snapshot();
    checkCustodyId(id, bound);
    return state;
  }

  function change(prior: CustodyState, action: CustodyAction) {
    const expected = advanceCustody(prior, action);
    checkCustodyId(id, bound);
    const saved = authority.change(prior, action);
    if (!sameCustody(saved, expected) || !sameCustody(snapshot(), expected))
      throw Error("custody-mismatch");
  }

  function signing(head: Head, reservation: Reservation) {
    guardSigning(snapshot(), pins, writer, head, reservation);
  }

  function release(head: Head) {
    guardRelease(snapshot(), pins, writer, head);
  }

  async function current(tx: Transaction) {
    checkCustodyId(id, bound);
    const result = await observed(pins, tx, bound);
    checkCustodyId(id, bound);
    return result;
  }

  // A retained marker is never evidence that a missing primary marker
  // can be reconstructed. Only intent tolerates an unfinished second write.
  async function confirm(view: Observation, prefix: PrefixStore) {
    const { prior, head, frozen } = view;
    const saved = await prefix.state();
    if (
      !exact(saved, head) ||
      (saved.frozen && !frozen) ||
      (prior.freeze === "frozen" && !saved.frozen)
    )
      throw Error("stale-prefix");
    if (!sameCustody(snapshot(), prior)) throw Error("custody-mismatch");
    checkFreezeRetry(prior, pins, writer, head, frozen, saved.frozen);
    return saved.frozen;
  }

  function inspect(db: Persistence, prefix?: PrefixStore) {
    return db.atomic(async (tx) => {
      const view = await current(tx);
      if (prefix && view.prior.freeze !== "open") await confirm(view, prefix);
      return { row: view.head, frozen: view.frozen };
    });
  }

  async function freeze(db: Persistence, expected: Head, prefix: PrefixStore, retain: RetainClock) {
    // Commit the observation even on refusal. No independent intent can
    // survive a rollback of this transaction because none is issued here.
    const before = await db.atomic(async (tx) => {
      if (!tx.freezeGuarded) throw Error("custody-unsupported");
      const { prior, head } = await current(tx);
      const pending = prior.pending !== null;
      const allowed = prior.freeze !== "open" || (await tx.observeWindow("freeze", pending));
      if (!same(expected, head)) return "stale-head";
      if (pending) return "recording-pending";
      if (!allowed) return "still-open";
      return Buffer.from(head.history);
    }, retain);
    if (typeof before === "string") throw Error(before);
    const { size, root, window } = await verifiedWindowHead(pins, before);
    if (!same(expected, { size, root })) throw Error("damaged-history");
    const checked = { size, root, history: before };

    // In each new transaction the adapter compares the two durable clocks
    // under the primary lock. Neither intent nor recovery samples time.
    async function locked(
      work: (tx: Transaction, view: Observation, retained: boolean) => Promise<void>,
    ) {
      let cutoff = window === null;
      await db.atomic(
        async (tx) => {
          if (!cutoff) throw Error("stale-prefix");
          const view = await current(tx);
          if (!exact(checked, view.head)) throw Error("stale-head");
          if (view.prior.pending) throw Error("recording-pending");
          const retained = await confirm(view, prefix);
          await work(tx, view, retained);
        },
        async (prior, next) => {
          await retain(prior, next);
          cutoff = !window || prior >= window.closes;
        },
      );
    }

    await locked(async (tx, { prior, frozen }) => {
      if (frozen) return;
      if (!tx.freezeGuarded) throw Error("custody-unsupported");
      if (prior.freeze === "open") change(prior, { kind: "begin-freeze", head: { size, root } });
      await tx.freezeGuarded({ size, root });
      guardFreeze(snapshot(), pins, writer, checked, "intent");
    });

    // Only a new transaction sees the committed marker. Recheck both
    // durable copies and the active writer after an interrupted prefix write.
    await locked(async (tx, view, retained) => {
      if (!view.frozen) throw Error("custody-mismatch");
      if (view.prior.freeze === "frozen") return;
      if (!retained) {
        await prefix.freeze({ size, root, history: Buffer.from(before) });
        const latest = await current(tx);
        if (
          !latest.frozen ||
          !exact(checked, latest.head) ||
          !sameCustody(latest.prior, view.prior)
        )
          throw Error("custody-mismatch");
        if (!(await confirm(latest, prefix))) throw Error("stale-prefix");
      }
      change(view.prior, { kind: "acknowledge-freeze", head: { size, root } });
    });
    return checked;
  }

  // Every transaction (including an empty resume) checks the independent
  // record under the primary lock. A stopped or frozen poll needs a separate
  // recovery procedure. Scheduled polls also need the existing clock copy.
  function protect(db: Persistence, clockReady: boolean): Persistence {
    return {
      async atomic<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
        if (!clockReady) throw Error("custody-unsupported");
        const outcome = await db.atomic(async (tx) => {
          const { head, prior } = await current(tx);
          if (prior.freeze !== "open") throw Error("recording-frozen");

          let ack: { kind: "acknowledge"; reservation: Reservation; head: Head } | undefined;
          const value = await fn({
            ...tx,
            async reserve(position, payload, credential) {
              if (!(await tx.reserve(position, payload, credential))) return false;
              // The slot is still uncommitted. Loss of either reply leaves
              // a mismatch that blocks both new work and automatic retries.
              change(prior, { kind: "reserve", reservation: { position, payload, credential } });
              return true;
            },
            async commit(position, payload, credential, note, next) {
              const reservation = { position, payload, credential };
              signing(head, reservation);
              await tx.commit(position, payload, credential, note, next);
              ack = {
                kind: "acknowledge",
                reservation,
                head: { size: next.size, root: next.root },
              };
            },
          });
          return { value, prior, ack };
        });

        // The coordinator validated the one-step extension with Lean before
        // commit. Only a durable primary result can advance the authority.
        if (outcome.ack) {
          change(outcome.prior, outcome.ack);
          release(outcome.ack.head);
        }
        return outcome.value;
      },
      close: () => db.close(),
    };
  }

  // Replaying a receipt never writes custody. For an older receipt prove
  // membership in the current acknowledged history before releasing it.
  async function replay(result: Recording | Reissued, latest: Head & { history: Buffer }) {
    const size = result.position + 1;
    if (size === latest.size) {
      if (result.root !== latest.root || !result.history.equals(latest.history))
        throw Error("damaged-history");
    } else {
      if (size > latest.size) throw Error("damaged-history");
      const link = await verifyAdmissionPrefix(pins, result.history, latest.history);
      if (
        link.prior.size !== size ||
        link.prior.root !== result.root ||
        link.size !== latest.size ||
        link.root !== latest.root
      )
        throw Error("damaged-history");
    }
    release(latest);
  }
  return { reservationId: id, binding: bound, protect, inspect, freeze, signing, replay, release };
}
