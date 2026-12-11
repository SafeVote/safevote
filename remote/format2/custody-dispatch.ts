// Custody is a separate commit domain for the supervised poll. Never infer
// a missing reservation or acknowledgement from the other database.
import { createHash } from "node:crypto";
import type { Witness } from "./coordinator.ts";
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
  activeHead,
  isSchedulePayload,
  checkSchedule,
  type ActiveSchedule,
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
  checkWinnerHistory,
  guardCandidate,
  guardFreeze,
  guardRelease,
  guardSigning,
  initialCustody,
  sameCustody,
  sameWinner,
  type CustodyAction,
  type CustodyState,
  type Reservation,
  type WitnessWinner,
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

// Only the original supervised signer for this recorder and retained prefix
// may supply an amendment note. A generic ballot/reissue witness can be
// wrapped; its return value need not be the signer's journaled response.
const admissionWitnesses = new WeakMap<
  Witness,
  { writer: string; authority: CustodyBinding["authority"]; prefix: PrefixStore }
>();
export function scopedAdmissionWitness(
  sign: Witness,
  binding: CustodyBinding,
  prefix: PrefixStore,
): Witness {
  admissionWitnesses.set(sign, { writer: binding.writer, authority: binding.authority, prefix });
  return sign;
}
export function requireAdmissionWitness(
  sign: Witness,
  binding: CustodyBinding,
  prefix: PrefixStore,
): void {
  const scope = admissionWitnesses.get(sign);
  if (
    !scope ||
    scope.writer !== binding.writer ||
    scope.authority !== binding.authority ||
    scope.prefix !== prefix
  )
    throw Error("witness-signer-mismatch");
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

function digest(row: Snapshot): string {
  const { history } = row;
  if (!(history instanceof Uint8Array) || !history.length || history.length > 16 * 1024 * 1024)
    throw Error("custody-mismatch");
  return createHash("sha256").update(history).digest("hex");
}

/** The signed checkpoint can vary even when the log root is identical. */
export function witnessWinner(before: Snapshot, note: Uint8Array, next: Snapshot): WitnessWinner {
  if (!(note instanceof Uint8Array) || !note.length || note.length > 1048576)
    throw Error("custody-mismatch");
  return {
    beforeDigest: digest(before),
    note: Buffer.from(note),
    head: { size: next.size, root: next.root },
    historyDigest: digest(next),
  };
}

function checkHistory(state: CustodyState, row: Snapshot) {
  if (state.winner || !state.pending) checkWinnerHistory(state, digest(row));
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
  checkHistory(prior, head);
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

export interface ActivationPin {
  size: number;
  digest: string;
}
/** Reconstruct the exact authored and witnessed event from its two physical
 * inputs. A later ordinary append can replace custody's last winner. */
export async function readInstallation(
  pins: Pins,
  tx: Pick<Transaction, "at" | "slotAt">,
  marker: ActivationPin,
): Promise<ActiveSchedule> {
  if (
    !Number.isSafeInteger(marker.size) ||
    marker.size < 2 ||
    marker.size > 256 ||
    !/^[0-9a-f]{64}$/.test(marker.digest)
  )
    throw Error("schedule-mismatch");
  const slot = await tx.slotAt?.(marker.size - 1);
  const before = await tx.at(marker.size - 1),
    after = await tx.at(marker.size);
  if (
    !slot?.note ||
    !before ||
    !after ||
    !isSchedulePayload(Buffer.from(slot.payload)) ||
    digest(after) !== marker.digest ||
    slot.position !== before.size ||
    after.size !== marker.size
  )
    throw Error("schedule-mismatch");
  const prior = await verifiedWindowHead(pins, Buffer.from(before.history));
  const result = await checkSchedule(
    pins,
    Buffer.from(before.history),
    Buffer.from(slot.payload),
    Buffer.from(slot.credential),
    Buffer.from(slot.note),
  );
  if (
    !same(before, prior) ||
    result.position !== before.size ||
    result.root !== after.root ||
    !result.history.equals(after.history)
  )
    throw Error("schedule-mismatch");
  return {
    size: after.size,
    root: result.root,
    history: result.history,
    opens: result.opens,
    oldCloses: result.oldCloses,
    closes: result.closes,
  };
}

/** Called with the primary election locked by the stopped activation operation.
 * The caller writes only the verified interval, keeping the clock floor intact. */
export async function authorizeWindow(
  pins: Pins,
  binding: CustodyBinding,
  prefix: PrefixStore,
  tx: Pick<Transaction, "at" | "slotAt" | "latest" | "pending" | "frozen">,
  high: number,
  marker: ActivationPin,
): Promise<ActiveSchedule> {
  const id = binding.authority.id;
  checkCustodyId(id, binding);
  const snapshot = binding.authority.snapshot();
  const installed = await readInstallation(pins, tx, marker);
  const prior = await tx.at(marker.size - 1),
    slot = await tx.slotAt?.(marker.size - 1);
  const checked = await tx.latest();
  if (
    !prior ||
    !slot?.note ||
    (await tx.pending()) ||
    (await tx.frozen()) ||
    !exact(installed, checked) ||
    snapshot.freeze !== "open" ||
    !snapshot.winner ||
    !sameWinner(snapshot.winner, witnessWinner(prior, slot.note, installed)) ||
    !Number.isSafeInteger(high) ||
    high < installed.opens
  )
    throw Error("schedule-mismatch");
  checkCustody(snapshot, pins, binding.writer, installed, null, false);
  if (!(prefix.retainClock && prefix.confirmPrevious)) throw Error("stale-prefix");
  const actual = await prefix.state();
  if (actual.frozen || !exact(installed, actual)) throw Error("stale-prefix");
  await prefix.retainClock(high, high, installed);
  prefix.confirmPrevious({ ...prior, history: Buffer.from(prior.history) }, installed);
  checkCustodyId(id, binding);
  if (
    binding.authority.closeBinding?.() !== null ||
    !sameCustody(snapshot, binding.authority.snapshot())
  )
    throw Error("custody-mismatch");
  return installed;
}

/** On an inactive primary, only the exact installed event may reopen for retry. */
export async function checkGuardedTip(
  pins: Pins,
  tx: Transaction,
  latest: Snapshot,
  binding: CustodyBinding,
): Promise<void> {
  const slot = await tx.slotAt?.(latest.size - 1);
  if (slot && isSchedulePayload(Buffer.from(slot.payload))) {
    await readInstallation(pins, tx, { size: latest.size, digest: digest(latest) });
    const prior = await tx.at(slot.position),
      winner = binding.authority.snapshot().winner;
    if (
      !prior ||
      !slot.note ||
      !winner ||
      !sameWinner(winner, witnessWinner(prior, slot.note, latest))
    )
      throw Error("custody-mismatch");
  } else {
    const tip = await verifiedWindowHead(pins, Buffer.from(latest.history));
    if (!same(tip, latest)) throw Error("damaged-history");
  }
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
  retainedNote(head: Snapshot, reservation: Reservation): Buffer | undefined;
  signing(head: Head, reservation: Reservation): void;
  replay(result: Recording | Reissued, latest: Head & { history: Buffer }): Promise<void>;
  release(head: Snapshot): void;
}

export function custodyDispatch(
  pins: Pins,
  binding: CustodyBinding,
  installed?: ActiveSchedule,
): CustodyDispatch {
  const id = bindingId(binding);
  const { writer, authority } = binding;
  const bound = { writer, authority };

  // A winner commits the primary, then takes the same row lock again to
  // acknowledge it in custody. Queue the writer's short storage operations
  // across that pair. Ballot checking and signing still run outside the queue.
  let nextStorage = Promise.resolve();
  function ordered(store: Persistence): Persistence {
    return {
      atomic(fn, retainClock) {
        const result = nextStorage.then(() => store.atomic(fn, retainClock));
        nextStorage = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
      close: () => store.close(),
    };
  }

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
    return expected;
  }

  function retainedNote(head: Snapshot, reservation: Reservation) {
    const state = snapshot();
    guardCandidate(state, pins, writer, head, reservation);
    checkHistory(state, head);
    return state.winner ? Buffer.from(state.winner.note) : undefined;
  }

  function signing(head: Head, reservation: Reservation) {
    guardSigning(snapshot(), pins, writer, head, reservation);
  }

  function release(head: Snapshot) {
    const state = snapshot();
    guardRelease(state, pins, writer, head);
    checkHistory(state, head);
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
    // The active interval came from the locked primary installation. Authenticate
    // the freeze head against it, then require both durable clocks at its cutoff
    // before every change to the independent intent or either frozen marker.
    const { size, root, window } = installed
      ? { ...(await activeHead(pins, installed, before)), window: installed }
      : await verifiedWindowHead(pins, before);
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
    return ordered({
      async atomic<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
        if (!clockReady) throw Error("custody-unsupported");
        const outcome = await db.atomic(async (tx) => {
          const { head, prior } = await current(tx);
          if (prior.freeze !== "open") throw Error("recording-frozen");

          let committed: CustodyState | undefined;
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
              // The coordinator checked this exact extension with Lean. Pin
              // its bytes independently while the primary is still pending.
              guardCandidate(prior, pins, writer, head, reservation);
              if (isSchedulePayload(payload) && prior.signer?.revision !== 5)
                throw Error("witness-signer-mismatch");
              const winner = witnessWinner(head, note, next);
              const chosen = prior.winner
                ? prior
                : change(prior, { kind: "retain", reservation, winner });
              if (
                !chosen.winner ||
                !sameWinner(chosen.winner, winner) ||
                !sameCustody(snapshot(), chosen)
              )
                throw Error("custody-mismatch");
              await tx.commit(position, payload, credential, note, next);
              if (!sameCustody(snapshot(), chosen)) throw Error("custody-mismatch");
              committed = chosen;
            },
          });
          return { value, committed };
        });

        // Reacquire the primary lock and clock after COMMIT. A changed
        // slot, renewed signature or lost write cannot authorize an ACK.
        const chosen = outcome.committed;
        if (chosen) {
          const { pending, winner } = chosen;
          if (!pending || !winner) throw Error("custody-mismatch");
          const latest = await db.atomic(async (tx) => {
            const { position, payload, credential } = pending;
            const before = await tx.at(position);
            const after = await tx.latest();
            const slot = await tx.existing(payload, credential);
            if (
              (await tx.frozen()) ||
              (await tx.pending()) ||
              !before ||
              !same(before, chosen.head) ||
              !slot?.note ||
              slot.position !== position ||
              !payload.equals(slot.payload) ||
              !credential.equals(slot.credential) ||
              !sameWinner(winner, witnessWinner(before, slot.note, after)) ||
              !sameCustody(snapshot(), chosen)
            )
              throw Error("custody-mismatch");
            change(chosen, { kind: "acknowledge", reservation: pending, head: winner.head });
            return after;
          });
          release(latest);
        }
        return outcome.value;
      },
      close: () => db.close(),
    });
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
  return {
    reservationId: id,
    binding: bound,
    protect,
    inspect: (db, prefix) => inspect(ordered(db), prefix),
    freeze: (db, expected, prefix, retain) => freeze(ordered(db), expected, prefix, retain),
    retainedNote,
    signing,
    replay,
    release,
  };
}
