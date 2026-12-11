// Guarded close is deliberately a separate operation from poll finalization.
// The caller supplies the independent ledger. A fresh ledger with the same
// election and writer must never replace the one chosen before signing.
import { createHash } from "node:crypto";
import {
  checkClosePrimary,
  emptyClosePrimary,
  type ClosePair,
  type ClosePrimary,
  type CloseStage,
} from "./close-custody.ts";
import { guardedVotingJournal, type ClosePrimaryStore, type Ledger } from "./close-dispatch.ts";
import { bindCountSigner, type CountSignerClient } from "./count-signer-client.ts";
import type { CustodyBinding } from "./custody-dispatch.ts";
import { prepareCanvass, prepareClosed, prepareGuardedTally, type Mode } from "./finalize.ts";
import type { Guardians, Operators, Outcome } from "./operator.ts";
import type { CloseBinding, Persistence, RetainClock, Transaction } from "./persistence.ts";
import type { PrefixStore } from "./prefix.ts";
import {
  activeHead,
  verifiedWindowHead,
  type ActiveSchedule,
  type Head,
  type Pins,
} from "./recording.ts";
import { checkWinnerHistory, guardFreeze } from "./reservation-custody.ts";

type RecorderTallyOperators = Omit<Operators, "count"> &
  (
    | { count: Operators["count"]; countSigner?: never }
    | { countSigner: CountSignerClient; count?: never }
  );

export interface RecorderClose {
  bindClose(expected: Head, ledger: Ledger): Promise<void>;
  prepareTally(
    expected: Head,
    ledger: Ledger,
    guardians: Guardians | "rehearsal",
    ops: RecorderTallyOperators,
  ): Promise<Outcome>;
  prepareClosed(
    expected: Head,
    ledger: Ledger,
    mode: Mode,
    ops: Pick<Operators, "voting" | "canvass" | "witness">,
  ): Promise<Buffer>;
  prepareCanvass(
    expected: Head,
    ledger: Ledger,
    mode: Mode,
    voting: Operators["voting"],
  ): Promise<Buffer>;
}

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}
function same(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}
function equal(a: CloseBinding, b: CloseBinding) {
  return (
    a.id === b.id &&
    a.reservationId === b.reservationId &&
    a.historyDigest === b.historyDigest &&
    same(a.head, b.head) &&
    a.pins.definition === b.pins.definition &&
    a.pins.election === b.pins.election
  );
}

// Recovery can inspect a completed freeze but cannot reserve, sign, or
// write close rows. Ordinary intake still requires an open authority.
export type RecoveryRead = <T>(
  read: (
    tx: Pick<Transaction, "first" | "latest" | "at" | "pending" | "frozen" | "existing">,
  ) => Promise<T>,
) => Promise<T>;

// Closing and restoring the frozen dashboard use exactly the same checks.
// Only close operations additionally require the original close ledger.
async function frozenTransactions(
  pins: Pins,
  db: Persistence,
  custody: CustodyBinding,
  prefix: PrefixStore,
  retain: RetainClock,
  head: Head,
  reservationId: string,
  installed?: ActiveSchedule,
  ledger?: Pick<Ledger, "id" | "reservationId">,
) {
  const { authority, writer } = custody;
  const id = ledger?.id;
  if (!prefix.confirmFrozen) throw Error("custody-unsupported");
  const confirm = prefix.confirmFrozen.bind(prefix);
  const saved = await prefix.state();
  if (!saved.frozen) throw Error("stale-prefix");
  if (!same(saved, head)) throw Error("stale-head");
  const frozen = { ...head, history: Buffer.from(saved.history) };
  const historyDigest = createHash("sha256").update(frozen.history).digest("hex");
  const checked = installed
    ? { ...(await activeHead(pins, installed, frozen.history)), window: installed }
    : await verifiedWindowHead(pins, frozen.history);
  match(same(checked, head));
  function guard() {
    confirm(frozen);
    if (ledger) match(ledger.id === id && ledger.reservationId === reservationId);
    match(authority.id === reservationId);
    const state = authority.snapshot();
    guardFreeze(state, pins, writer, head, "frozen");
    checkWinnerHistory(state, historyDigest);
    match(authority.id === reservationId);
    return state;
  }
  async function boundary(tx: Transaction) {
    const stop = await tx.frozen();
    const latest = await tx.latest();
    match(
      !!stop &&
        same(stop, head) &&
        same(latest, head) &&
        frozen.history.equals(latest.history) &&
        !(await tx.pending()),
    );
    guard();
  }
  async function locked<T>(work: (tx: Transaction) => Promise<T>) {
    let cutoff = checked.window === null;
    const result = await db.atomic(
      async (tx) => {
        if (!cutoff) throw Error("stale-prefix");
        if (ledger && (!tx.closeRows || !tx.bindClose || !tx.saveClose))
          throw Error("custody-unsupported");
        await boundary(tx);
        const answer = await work(tx);
        guard();
        return answer;
      },
      async (prior, next) => {
        if (prior !== next) throw Error("stale-prefix");
        await retain(prior, next);
        cutoff = !checked.window || prior >= checked.window.closes;
      },
    );
    guard();
    return result;
  }

  return { locked, boundary, guard, frozen, historyDigest };
}

export async function frozenReader(
  pins: Pins,
  db: Persistence,
  custody: CustodyBinding,
  prefix: PrefixStore,
  retain: RetainClock,
  head: Head,
  reservationId: string,
  installed?: ActiveSchedule,
): Promise<RecoveryRead> {
  const { locked } = await frozenTransactions(
    pins,
    db,
    custody,
    prefix,
    retain,
    head,
    reservationId,
    installed,
  );
  return (read) => locked(read);
}

export function recorderClose(
  trusted: Pins,
  db: Persistence,
  custody: CustodyBinding,
  prefix: PrefixStore,
  retain: RetainClock,
  installed?: ActiveSchedule,
): RecorderClose {
  const pins = Object.freeze({ ...trusted });
  const { authority } = custody;
  const reservationId = authority.id;

  async function session(expected: Head, ledger: Ledger) {
    const head = Object.freeze({ size: expected.size, root: expected.root });
    const id = ledger.id;
    if (!authority.bindClose || !authority.closeBinding) throw Error("custody-unsupported");
    const readPin = authority.closeBinding.bind(authority);
    const pin = authority.bindClose.bind(authority);
    const { locked, boundary, guard, frozen, historyDigest } = await frozenTransactions(
      pins,
      db,
      custody,
      prefix,
      retain,
      head,
      reservationId,
      installed,
      ledger,
    );
    match(ledger.id === id);
    const binding: CloseBinding = Object.freeze({ id, reservationId, pins, head, historyDigest });

    function bindingStatus() {
      const current = readPin();
      if (!current) return "absent";
      match(equal(current.binding, binding));
      return current.acknowledged ? "acknowledged" : "intent";
    }

    function loadRows(tx: Transaction) {
      if (!tx.closeRows) throw Error("custody-unsupported");
      return tx.closeRows(binding);
    }
    async function checkedRows(tx: Transaction) {
      const current = await loadRows(tx);
      checkClosePrimary(ledger.snapshot(), guard(), current);
      return current;
    }
    async function bind() {
      await locked(async (tx) => {
        if (bindingStatus() !== "acknowledged") {
          if (!tx.bindClose) throw Error("custody-unsupported");
          const initial = ledger.snapshot();
          match(initial.serial === 0);
          checkClosePrimary(initial, guard(), emptyClosePrimary());
          pin(binding, false);
          match(bindingStatus() === "intent");
          await tx.bindClose(binding);
          await boundary(tx);
        }
        await checkedRows(tx);
      });
      // A committed primary binding must be observed in a new transaction.
      // Once acknowledged, even explicit provisioning cannot repair a rollback.
      await locked(async (tx) => {
        await checkedRows(tx);
        const status = bindingStatus();
        match(status !== "absent");
        if (status === "intent") pin(binding, true);
        match(bindingStatus() === "acknowledged");
      });
    }

    const primary: ClosePrimaryStore = {
      ...binding,
      atomic<T>(
        work: (current: ClosePrimary, insert: (stage: CloseStage, pair: ClosePair) => void) => T,
      ) {
        return locked(async (tx) => {
          match(bindingStatus() === "acknowledged");
          // Only guardedVotingJournal calls this private port. Its synchronous
          // callback checks these rows against a fresh ledger snapshot before
          // doing any work. Binding and post-insert reads check independently.
          const current = await loadRows(tx);
          guard();
          let queued: { stage: CloseStage; pair: ClosePair } | undefined;
          let active = true;
          const insert = (stage: CloseStage, pair: ClosePair) => {
            match(active && !queued && !current[stage]);
            queued = {
              stage,
              pair: { request: Buffer.from(pair.request), response: Buffer.from(pair.response) },
            };
          };
          // Only a synchronous, internal journal callback sees the insert port.
          // Await all storage work here, never inside the journal callback.
          let result: T;
          try {
            result = work(current, insert);
          } finally {
            active = false;
          }
          if (queued) {
            if (!tx.saveClose) throw Error("custody-unsupported");
            const { stage, pair } = queued;
            await tx.saveClose(binding, stage, pair);
            await boundary(tx);
            const stored = (await checkedRows(tx))[stage];
            match(
              !!stored &&
                stored.request.equals(pair.request) &&
                stored.response.equals(pair.response),
            );
          }
          match(bindingStatus() === "acknowledged");
          return result;
        });
      },
    };
    return { bind, primary, frozen, binding };
  }
  return {
    async bindClose(expected, ledger) {
      await (await session(expected, ledger)).bind();
    },
    async prepareTally(expected, ledger, guardians, ops) {
      const { voting, canvass, witness, count, countSigner } = ops;
      if ("countSigner" in ops) match(!!countSigner && !("count" in ops));
      else match(typeof count === "function");
      const { primary, frozen, binding } = await session(expected, ledger);
      const signer = countSigner ? bindCountSigner(binding, countSigner) : count;
      const journal = guardedVotingJournal(
        primary,
        authority,
        ledger,
        typeof signer === "function" ? undefined : signer.keyDigest,
      );
      return prepareGuardedTally(
        pins,
        frozen,
        {
          voting,
          canvass,
          count: signer,
          witness,
        },
        journal,
        guardians,
      );
    },
    async prepareClosed(expected, ledger, mode, ops) {
      const { voting, canvass, witness } = ops;
      const { primary, frozen } = await session(expected, ledger);
      const journal = guardedVotingJournal(primary, authority, ledger);
      return prepareClosed(pins, frozen, mode, { voting, canvass, witness }, journal);
    },
    async prepareCanvass(expected, ledger, mode, voting) {
      const { primary, frozen } = await session(expected, ledger);
      const journal = guardedVotingJournal(primary, authority, ledger);
      return prepareCanvass(pins, frozen, mode, voting, journal);
    },
  };
}
