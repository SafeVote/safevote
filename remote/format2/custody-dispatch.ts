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
  sameCustody,
  type CustodyAction,
  type CustodyState,
  type Reservation,
} from "./reservation-custody.ts";

export interface CustodyBinding {
  writer: string;
  authority: {
    snapshot(): CustodyState;
    change(prior: CustodyState, action: CustodyAction): CustodyState;
  };
}

function request(slot: Slot): Reservation {
  if (slot.note !== null) throw Error("custody-mismatch");
  return {
    position: slot.position,
    payload: Buffer.from(slot.payload),
    credential: Buffer.from(slot.credential),
  };
}

export interface CustodyDispatch {
  protect(db: Persistence, clockReady: boolean): Persistence;
  signing(head: Head, reservation: Reservation): void;
  replay(result: Recording | Reissued, latest: Head & { history: Buffer }): Promise<void>;
  release(head: Head): void;
}

export function custodyDispatch(pins: Pins, binding: CustodyBinding): CustodyDispatch {
  const { writer, authority } = binding;
  if (
    !authority ||
    typeof authority.snapshot !== "function" ||
    typeof authority.change !== "function"
  )
    throw Error("invalid-custody");

  function change(prior: CustodyState, action: CustodyAction) {
    const expected = advanceCustody(prior, action);
    const saved = authority.change(prior, action);
    if (!sameCustody(saved, expected) || !sameCustody(authority.snapshot(), expected))
      throw Error("custody-mismatch");
  }

  function signing(head: Head, reservation: Reservation) {
    guardSigning(authority.snapshot(), pins, writer, head, reservation);
  }

  function release(head: Head) {
    guardRelease(authority.snapshot(), pins, writer, head);
  }

  // Every transaction (including an empty resume) checks the independent
  // record under the primary lock. A stopped or frozen poll needs a separate
  // recovery procedure. Scheduled polls also need the existing clock copy.
  function protect(db: Persistence, clockReady: boolean): Persistence {
    return {
      async atomic<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
        if (!clockReady) throw Error("custody-unsupported");
        const outcome = await db.atomic(async (tx) => {
          if (await tx.frozen()) throw Error("custody-unsupported");
          const head = await tx.latest();
          const pending = await tx.pending();
          const prior = authority.snapshot();
          checkCustody(prior, pins, writer, head, pending ? request(pending) : null);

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
