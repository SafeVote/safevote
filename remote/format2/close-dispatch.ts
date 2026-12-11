// Rehearsal port for the seven stages shared with finalize. The host must
// serialize work against the exact frozen history and its retained marker.
// No signer or Lean call runs inside a primary transaction.
import { createHash } from "node:crypto";
import { frame, type Head, type Pins } from "./recording.ts";
import {
  checkClosePrimary,
  sameClose,
  guardCloseCandidate,
  guardCloseSigning,
  type ClosePair,
  type ClosePrimary,
  type CloseStage,
  type CloseState,
  type CloseAction,
} from "./close-custody.ts";
import { closeContext, type VotingJournal } from "./finalize.ts";
import { checkWinnerHistory, type CustodyState } from "./reservation-custody.ts";

export type { ClosePair, ClosePrimary, CloseStage };
export interface ClosePrimaryStore {
  readonly id: string;
  readonly reservationId: string;
  readonly head: Head;
  readonly pins: Pins;
  readonly historyDigest: string;
  // A fresh read of all slots under the writer lock, with insert-if-absent.
  // Resolve only after commit. No other stages may exist in this rehearsal.
  atomic<T>(
    work: (rows: ClosePrimary, insert: (stage: CloseStage, pair: ClosePair) => void) => T,
  ): Promise<T>;
}
export interface Ledger {
  readonly id: string;
  readonly reservationId: string;
  snapshot(): CloseState;
  change(prior: CloseState, action: CloseAction): CloseState;
}
function requireMatch(condition: boolean): asserts condition {
  if (!condition) throw Error("custody-mismatch");
}

// The ordinal alone cannot identify a winner. Two valid signatures over the
// same statement can differ, and the next fingerprint depends on those bytes.
function requirePrefix(state: CloseState, prior: readonly Buffer[] | undefined) {
  requireMatch(
    state.serial === 16 &&
      Array.isArray(prior) &&
      state.countPrefix.length === prior.length &&
      state.countPrefix.every((pair, i) => Buffer.isBuffer(prior[i]) && pair.equals(prior[i])),
  );
}

export function guardedVotingJournal(
  primary: ClosePrimaryStore,
  authority: { readonly id: string; snapshot(): CustodyState },
  ledger: Ledger,
  countKeyDigest?: string,
): VotingJournal {
  const id = ledger.id;
  const reservationId = ledger.reservationId;
  const digest = primary.historyDigest;
  function checkedCustody() {
    const custody = authority.snapshot();
    checkWinnerHistory(custody, digest);
    return custody;
  }
  function binding() {
    requireMatch(
      id === ledger.id &&
        id === primary.id &&
        reservationId === primary.reservationId &&
        digest === primary.historyDigest &&
        reservationId === ledger.reservationId &&
        reservationId === authority.id &&
        /^[0-9a-f]{64}$/.test(id) &&
        /^[0-9a-f]{64}$/.test(reservationId),
    );
  }
  binding();
  function locked<T>(
    work: (
      state: CloseState,
      custody: CustodyState,
      rows: ClosePrimary,
      insert: (stage: CloseStage, pair: ClosePair) => void,
    ) => T,
  ) {
    return primary.atomic((rows, insert) => {
      binding();
      const state = ledger.snapshot();
      const custody = checkedCustody();
      const { pins, head } = primary;
      requireMatch(
        state.pins.definition === pins.definition &&
          state.pins.election === pins.election &&
          state.head.root === head.root &&
          state.head.size === head.size,
      );
      checkClosePrimary(state, custody, rows);
      const result = work(state, custody, rows, insert);
      binding();
      return result;
    });
  }
  return {
    read(stage, request) {
      return locked((state) => {
        // The finalizer verifies the SVA1 before it constructs this context.
        // Reject a valid request from another election or frozen checkpoint.
        const matches = (mode: "rehearsal" | "external") => {
          const context = closeContext(state.pins, state.head, mode);
          if (
            stage !== "freeze" &&
            !state.freeze?.request.subarray(0, context.length).equals(context)
          )
            return false;
          const scope =
            stage === "counts" && countKeyDigest !== undefined
              ? closeContext(state.pins, state.head, mode, countKeyDigest)
              : context;
          const prefix = Buffer.concat([scope, frame(Buffer.from(stage))]);
          if (
            !request.subarray(0, prefix.length).equals(prefix) ||
            request.length <= prefix.length + 4
          )
            return false;
          const raw = request.subarray(prefix.length + 4);
          return (
            raw.length === request.readUInt32BE(prefix.length) &&
            (stage !== "freeze" || createHash("sha256").update(raw).digest("hex") === digest)
          );
        };
        requireMatch(matches("rehearsal") || matches("external"));
        const next = ledger.change(state, { kind: "begin", stage, request });
        const winner = next[stage]?.response;
        return winner ? Buffer.from(winner) : undefined;
      });
    },
    countProgress(request) {
      return locked((state, custody) => {
        // A full prefix can survive a crash immediately before compaction.
        guardCloseCandidate(state, custody, request, "counts");
        requireMatch(state.serial === 16);
        return state.countPrefix.map((pair) => Buffer.from(pair));
      });
    },
    beforeSigning(request, stage, prior) {
      return locked((state, custody) => {
        if (stage === "counts") requirePrefix(state, prior);
        guardCloseSigning(state, custody, request, stage);
      });
    },
    afterSigning(request, stage, prior) {
      return locked((state, custody) => {
        if (stage === "counts") requirePrefix(state, prior);
        guardCloseCandidate(state, custody, request, stage);
      });
    },
    appendCount(request, prior, pair) {
      return locked((state, custody, rows) => {
        requirePrefix(state, prior);
        guardCloseSigning(state, custody, request, "counts");
        const saved = ledger.change(state, {
          kind: "append",
          stage: "counts",
          request,
          index: prior.length,
          response: pair,
        });
        // Never issue the next signature on the strength of a write reply.
        const confirmed = ledger.snapshot();
        checkClosePrimary(confirmed, checkedCustody(), rows);
        requireMatch(sameClose(saved, confirmed) && !!confirmed.counts?.request.equals(request));
        requirePrefix(confirmed, [...prior, pair]);
      });
    },
    save(stage, request, response) {
      return locked((state) => {
        const next = ledger.change(state, { kind: "retain", stage, request, response });
        const winner = next[stage]?.response;
        requireMatch(!!winner);
        return Buffer.from(winner);
      });
    },
    async validated(stage, request, response) {
      // A racing candidate can lose. The shared finalizer revalidates the
      // actual winner (including a read hit) before allowing this insert.
      await locked((state, _custody, rows, insert) => {
        const winner = state[stage];
        requireMatch(
          !!winner?.response && winner.request.equals(request) && winner.response.equals(response),
        );
        if (!rows[stage])
          insert(stage, { request: Buffer.from(request), response: Buffer.from(response) });
      });
      // Read in a separate transaction. An acknowledgment is evidence of
      // committed bytes, even when the caller loses the reply to this step.
      await locked((state, _custody, rows) => {
        const saved = rows[stage];
        requireMatch(!!saved && saved.request.equals(request) && saved.response.equals(response));
        ledger.change(state, {
          kind: "acknowledge",
          stage,
          request: saved.request,
          response: saved.response,
        });
        // The final witness has no successor to catch a dropped write.
        // Read the ledger itself before releasing any derived result.
        const confirmed = ledger.snapshot();
        checkClosePrimary(confirmed, checkedCustody(), rows);
        requireMatch(confirmed[stage]?.acknowledged === true);
      });
    },
  };
}
