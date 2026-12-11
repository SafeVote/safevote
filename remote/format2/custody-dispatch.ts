// Opt-in rehearsal only. Custody is a separate commit domain. Never infer
// a missing reservation or acknowledgement from the other database.
import type { Persistence, Slot, Transaction } from "./persistence.ts";
import {
  verifyAdmissionPrefix,
  type Head,
  type Pins,
  type Recording,
  type Reissued,
} from "./recording.ts";
import {
  advanceCustody,
  checkCustody,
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
  if (await tx.frozen()) throw Error("custody-unsupported");
  const head = await tx.latest();
  const pending = await tx.pending();
  const prior = binding.authority.snapshot();
  checkCustody(prior, pins, binding.writer, head, pending ? request(pending) : null);
  return { head, prior };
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
  protect(db: Persistence, clockReady: boolean): Persistence;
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

  // Every transaction (including an empty resume) checks the independent
  // record under the primary lock. A stopped or frozen poll needs a separate
  // recovery procedure. Scheduled polls also need the existing clock copy.
  function protect(db: Persistence, clockReady: boolean): Persistence {
    return {
      async atomic<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
        if (!clockReady) throw Error("custody-unsupported");
        const outcome = await db.atomic(async (tx) => {
          checkCustodyId(id, bound);
          const { head, prior } = await observed(pins, tx, bound);
          checkCustodyId(id, bound);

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
  return { protect, signing, replay, release };
}
