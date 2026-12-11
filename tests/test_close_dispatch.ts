// Real frozen election, signer and independent SQLite journals. The primary
// double can fail a commit or restore a prior cut without changing custody.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkClose,
  checkCount,
  prepareCanvassClose,
  prepareVotingClose,
  proposeClose,
  proposeCount,
  type SignedRow,
} from "../remote/format2/close.ts";
import {
  advanceClose,
  closeStages,
  copyClose,
  copyClosePrimary,
  emptyClosePrimary,
} from "../remote/format2/close-custody.ts";
import {
  guardedVotingJournal,
  type ClosePair,
  type ClosePrimary,
  type ClosePrimaryStore,
  type CloseStage,
} from "../remote/format2/close-dispatch.ts";
import {
  closeContext,
  prepareCanvass,
  prepareClosed,
  prepareGuardedTally,
  type VotingJournal,
} from "../remote/format2/finalize.ts";
import { frame, operatorBytes, setupReport, verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { advanceCustody } from "../remote/format2/reservation-custody.ts";
import { twoContestFixture } from "./two-contest-fixture.ts";

function pairOf(row: SignedRow): Buffer {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

function copy(pair: ClosePair): ClosePair {
  return { request: Buffer.from(pair.request), response: Buffer.from(pair.response) };
}

class Primary implements ClosePrimaryStore {
  readonly id: string;
  readonly reservationId: string;
  readonly head = { ...head };
  readonly pins = { ...pins };
  historyDigest = createHash("sha256").update(history).digest("hex");

  constructor(id: string, reservationId: string) {
    this.id = id;
    this.reservationId = reservationId;
  }

  rows: ClosePrimary = emptyClosePrimary();
  locked = false;
  omit?: CloseStage;
  beforeCommit?: (stage: CloseStage, pair: ClosePair) => void;

  async atomic<T>(
    work: (rows: ClosePrimary, insert: (stage: CloseStage, pair: ClosePair) => void) => T,
  ): Promise<T> {
    assert(!this.locked);
    this.locked = true;
    try {
      const next = { ...this.rows };
      const result = work(copyClosePrimary(this.rows), (stage, pair) => {
        assert.equal(next[stage], null);
        if (stage !== this.omit) next[stage] = copy(pair);
      });
      for (const stage of closeStages) {
        const row = next[stage];
        if (row && !this.rows[stage]) this.beforeCommit?.(stage, copy(row));
      }
      this.rows = next;
      return result;
    } finally {
      this.locked = false;
    }
  }
}

function unexpected(): never {
  throw Error("unexpected-signer");
}

const { pins, history, operators, guardians } = await twoContestFixture();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const statement = await prepareVotingClose(pins, history);
const mismatch = { message: "custody-mismatch" };
const dir = mkdtempSync(join(tmpdir(), "sv-close-dispatch-"));
const path = join(dir, "reservation.sqlite");
const closePath = join(dir, "close.sqlite");

function provision(file: string) {
  const authority = openSqliteCustody(file, pins, { writer: "sv_first", head });
  const intent = authority.change(authority.snapshot(), { kind: "begin-freeze", head });
  authority.change(intent, { kind: "acknowledge-freeze", head });
  return authority;
}

try {
  let authority = provision(path);
  const other = provision(join(dir, "other.sqlite"));
  let ledger = openSqliteCloseCustody(closePath, pins, authority, true);
  const primary = new Primary(ledger.id, authority.id);
  try {
    assert.deepEqual(authority.snapshot(), other.snapshot());
    assert.notEqual(authority.id, other.id);
    assert.throws(() => guardedVotingJournal(primary, other, ledger), mismatch);
    assert.throws(
      () => guardedVotingJournal(new Primary(other.id, authority.id), authority, ledger),
      mismatch,
    );
    assert.throws(
      () => guardedVotingJournal(new Primary(ledger.id, other.id), authority, ledger),
      mismatch,
    );
    for (const corrupt of [
      (p: Primary) => {
        p.historyDigest = "00".repeat(32);
      },
      (p: Primary) => {
        p.head.size++;
      },
      (p: Primary) => {
        p.pins.definition = "00".repeat(32);
      },
    ]) {
      const changed = new Primary(ledger.id, authority.id);
      corrupt(changed);
      const wrong = guardedVotingJournal(changed, authority, ledger);
      await assert.rejects(prepareCanvass(pins, frozen, "external", unexpected, wrong), mismatch);
      assert.deepEqual(changed.rows, emptyClosePrimary());
      assert.equal(ledger.snapshot().serial, 0);
    }
    const journal = guardedVotingJournal(primary, authority, ledger);
    primary.beforeCommit = (stage, pair) => {
      const retained = ledger.snapshot();
      assert.deepEqual(retained[stage], { ...pair, acknowledged: false });
      if (stage === "voting") throw Error("primary-interrupted");
    };
    let calls = 0;
    async function sign(bytes: Buffer) {
      calls++;
      assert(!primary.locked);
      assert.deepEqual(bytes, statement);
      const intent = ledger.snapshot();
      assert.equal(intent.serial, 4);
      assert.equal(intent.voting?.response, null);
      assert.deepEqual(intent.freeze, { ...primary.rows.freeze, acknowledged: true });
      return operators.voting(bytes);
    }
    // Probe each empty signer slot before its first intent. A mismatched
    // request or a missing acknowledged predecessor must leave it unused.
    const probed: CloseStage[] = [];
    function probe(port: VotingJournal): VotingJournal {
      return {
        ...port,
        async validated(stage, request, response) {
          if (stage !== "freeze" && stage !== "voting" && !ledger.snapshot()[stage]?.acknowledged) {
            // An apparently successful insert is insufficient. The winner
            // must actually be present in the next primary transaction.
            const chosen = ledger.snapshot();
            assert.deepEqual(chosen[stage], { request, response, acknowledged: false });
            primary.omit = stage;
            await assert.rejects(port.validated(stage, request, response), mismatch);
            delete primary.omit;
            assert.equal(primary.rows[stage], null);
            assert.deepEqual(ledger.snapshot(), chosen);
          }
          await port.validated(stage, request, response);
        },
        async read(stage, request) {
          const before = ledger.snapshot();
          if (stage === "freeze" || before[stage]) return port.read(stage, request);
          probed.push(stage);
          const index = closeStages.indexOf(stage);
          const previous = closeStages[index - 1];
          assert(previous && primary.rows[previous]);
          assert.equal(before.serial, index * 3);
          const tag = frame(Buffer.from(stage));
          const context = closeContext(pins, head, "external");
          const payload = request.subarray(context.length + tag.length);
          const wrong = stage === "voting" ? "canvass" : "voting";
          for (const bad of [
            Buffer.concat([closeContext(pins, head, "rehearsal"), tag, payload]),
            Buffer.concat([context, frame(Buffer.from(wrong)), payload]),
            Buffer.concat([context, tag, Buffer.alloc(4)]),
          ]) {
            await assert.rejects(port.read(stage, bad), mismatch);
            assert.deepEqual(ledger.snapshot(), before);
          }
          const intact = primary.rows;
          primary.rows = { ...intact, [previous]: null };
          await assert.rejects(port.read(stage, request), mismatch);
          primary.rows = intact;
          assert.deepEqual(ledger.snapshot(), before);

          const result = await port.read(stage, request);
          assert.equal(result, undefined);
          const pending = ledger.snapshot();
          assert.equal(pending.serial, before.serial + 1);
          await assert.rejects(port.beforeSigning(request, wrong), mismatch);
          await assert.rejects(port.afterSigning(request, wrong), mismatch);
          await assert.rejects(port.validated(stage, request, Buffer.of(1)), mismatch);
          assert.deepEqual(ledger.snapshot(), pending);
          assert.equal(primary.rows[stage], null);
          return result;
        },
      };
    }
    await assert.rejects(prepareCanvass(pins, frozen, "external", sign, probe(journal)), {
      message: "primary-interrupted",
    });
    assert.equal(calls, 1);
    assert(primary.rows.freeze);
    assert.equal(primary.rows.voting, null);
    const incomplete = primary.rows;
    const retained = ledger.snapshot();
    assert.equal(retained.serial, 5);
    const winner = retained.voting;
    assert(winner?.response && !winner.acknowledged);

    // Restart with only the retained voting winner. A mode change must
    // neither reuse the signature nor finish the interrupted insertion.
    ledger.close();
    authority.close();
    delete primary.beforeCommit;
    authority = openSqliteCustody(path, pins);
    ledger = openSqliteCloseCustody(closePath, pins, authority);
    let resumed = guardedVotingJournal(primary, authority, ledger);
    await assert.rejects(prepareCanvass(pins, frozen, "rehearsal", unexpected, resumed), mismatch);
    assert.deepEqual(primary.rows, incomplete);
    assert.deepEqual(ledger.snapshot(), retained);
    const retry = () => prepareCanvass(pins, frozen, "external", unexpected, resumed);
    const canvass = await retry();
    assert.deepEqual(primary.rows.voting, { request: winner.request, response: winner.response });
    const complete = ledger.snapshot();
    assert.deepEqual(complete, {
      ...retained,
      serial: 6,
      voting: { ...winner, acknowledged: true },
    });
    const entryEnd = 4 + winner.response.readUInt32BE();
    const entry = winner.response.subarray(4, entryEnd);
    const body = winner.response.subarray(entryEnd + 4);
    assert.deepEqual(Buffer.concat([frame(entry), frame(body)]), winner.response);
    assert.deepEqual(canvass, await prepareCanvassClose(pins, history, { entry, body }));
    assert.deepEqual(await retry(), canvass);

    // Once acknowledged, the very same missing row is rollback.
    const committed = primary.rows;
    primary.rows = incomplete;
    await assert.rejects(retry(), mismatch);
    assert.deepEqual(primary.rows, incomplete);
    assert.deepEqual(ledger.snapshot(), complete);
    primary.rows = committed;
    // Complete the witnessed close with real signers. Derive the
    // checkpoint independently from the exact primary voting and canvass rows.
    const vote = { entry, body };
    const signed: string[] = [];
    let end: SignedRow | undefined;
    let expected: Buffer | undefined;
    const closeOps = {
      voting: unexpected,
      count: unexpected,
      guardians: unexpected,
      async canvass(bytes: Buffer) {
        assert(!primary.locked);
        assert.equal(ledger.snapshot().serial, 7);
        assert.deepEqual(bytes, canvass);
        signed.push("canvass");
        end = await operators.canvass(bytes);
        return end;
      },
      async witness(bytes: Buffer) {
        assert(!primary.locked);
        const current = ledger.snapshot();
        assert.equal(current.serial, 10);
        assert(end && current.canvass?.acknowledged);
        assert.deepEqual(
          current.canvass.response,
          Buffer.concat([frame(end.entry), frame(end.body)]),
        );
        assert.deepEqual(bytes, await proposeClose(pins, history, vote, end));
        signed.push("close-witness");
        const note = await operators.witness(bytes);
        expected = await checkClose(pins, history, vote, end, note);
        return note;
      },
    };
    // Neither witnessed record may be released when the ledger returns a
    // stale or predicted acknowledgement without persisting that result.
    const disabled = {
      voting: unexpected,
      canvass: unexpected,
      count: unexpected,
      witness: unexpected,
    };
    async function dropAck(
      stage: "close-witness" | "count-witness",
      run: (port: VotingJournal, fresh: boolean) => Promise<unknown>,
    ) {
      const serial = 3 * closeStages.indexOf(stage) + 2;
      for (const reply of ["stale", "predicted"] as const) {
        let dropped = 0;
        const faulty = guardedVotingJournal(primary, authority, {
          ...ledger,
          change(prior, action) {
            if (action.kind !== "acknowledge" || action.stage !== stage)
              return ledger.change(prior, action);
            dropped++;
            assert.equal(prior.serial, serial);
            return reply === "stale" ? prior : advanceClose(prior, authority.snapshot(), action);
          },
        });
        const fresh = reply === "stale";
        await assert.rejects(run(fresh ? probe(faulty) : faulty, fresh), mismatch);
        assert.equal(dropped, 1);
        const pending = ledger.snapshot();
        assert.equal(pending.serial, serial);
        assert(primary.rows[stage]);
        assert.deepEqual(pending[stage], { ...primary.rows[stage], acknowledged: false });
      }
    }
    await dropAck("close-witness", (port, fresh) =>
      prepareClosed(pins, frozen, "external", fresh ? closeOps : disabled, port),
    );
    const replay = () => prepareClosed(pins, frozen, "external", disabled, resumed);
    const closed = await replay();
    assert.deepEqual(closed, expected);
    assert.equal(closed.subarray(0, 4).toString("ascii"), "SVT1");
    assert.deepEqual(probed, ["voting", "canvass", "close-witness"]);
    assert.deepEqual(signed, ["canvass", "close-witness"]);
    const all = ledger.snapshot();
    assert.equal(all.serial, 12);
    const saved = primary.rows;
    for (const stage of ["canvass", "close-witness"] as const) {
      assert.deepEqual(all[stage], { ...saved[stage], acknowledged: true });
      primary.rows = { ...saved, "close-witness": null, [stage]: null };
      await assert.rejects(replay(), mismatch);
      assert.deepEqual(ledger.snapshot(), all);
    }
    primary.rows = saved;
    assert.deepEqual(await replay(), closed);
    assert.deepEqual(ledger.snapshot(), all);

    // Both contests share one durable request. Each verified signed pair
    // survives a restart before the primary sees any part of the batch.
    const counts: SignedRow[] = [];
    const messages: Buffer[] = [];
    let tally: Buffer | undefined;
    const tallyOps = {
      ...disabled,
      async count(bytes: Buffer) {
        assert(!primary.locked);
        const intent = ledger.snapshot();
        assert.equal(intent.serial, 16);
        assert.equal(intent.counts?.response, null);
        assert.equal(primary.rows.counts, null);
        assert.deepEqual(intent.countPrefix, counts.map(pairOf));
        messages.push(Buffer.from(bytes));
        const row = await operators.count(bytes);
        counts.push(row);
        return row;
      },
      async witness(bytes: Buffer) {
        assert(!primary.locked);
        const current = ledger.snapshot();
        assert.equal(current.serial, 19);
        assert(current.counts?.acknowledged);
        assert.deepEqual(current.countPrefix, []);
        assert.equal(counts.length, 2);
        assert.notDeepEqual(messages[0], messages[1]);
        assert.deepEqual(current.counts.response, Buffer.concat(counts.map(pairOf)));
        assert.deepEqual(bytes, await proposeCount(pins, closed, counts));
        const note = await operators.witness(bytes);
        tally = await checkCount(pins, closed, note, counts);
        return note;
      },
    };
    for (const ordinal of [0, 1]) {
      const port = probe(resumed);
      const interrupted: VotingJournal = {
        ...port,
        async appendCount(request, prior, pair) {
          assert(typeof port.appendCount === "function");
          assert.equal(prior.length, ordinal);
          assert.deepEqual([...prior, pair], counts.map(pairOf));
          const before = ledger.snapshot();
          assert.deepEqual(before.countPrefix, prior);
          // An append response that predicts the new state without saving
          // it must fail before control can pass to the next signer.
          let dropped = 0;
          const faulty = guardedVotingJournal(primary, authority, {
            ...ledger,
            change(snapshot, action) {
              dropped++;
              return advanceClose(snapshot, authority.snapshot(), action);
            },
          });
          assert(typeof faulty.appendCount === "function");
          await assert.rejects(faulty.appendCount(request, prior, pair), mismatch);
          assert.equal(dropped, 1);
          assert.deepEqual(ledger.snapshot(), before);
          await port.appendCount(request, prior, pair);
          throw Error("interrupted-after-append");
        },
      };
      await assert.rejects(
        prepareGuardedTally(
          pins,
          frozen,
          { ...disabled, count: (bytes) => tallyOps.count(bytes) },
          interrupted,
          ordinal === 0
            ? (request) => {
                assert(!primary.locked);
                assert.equal(ledger.snapshot().serial, 13);
                return guardians(request);
              }
            : unexpected,
        ),
        { message: "interrupted-after-append" },
      );
      assert.equal(counts.length, ordinal + 1);
      ledger.close();
      authority.close();
      authority = openSqliteCustody(path, pins);
      ledger = openSqliteCloseCustody(closePath, pins, authority);
      resumed = guardedVotingJournal(primary, authority, ledger);
      const pending = ledger.snapshot();
      assert.equal(pending.serial, 16);
      assert.equal(pending.counts?.response, null);
      assert.deepEqual(pending.countPrefix, counts.map(pairOf));
      assert.equal(primary.rows.counts, null);
      assert(pending.counts);
      const request = pending.counts.request;
      assert(typeof resumed.countProgress === "function");
      const changed = await resumed.countProgress(request);
      assert.deepEqual(changed, pending.countPrefix);
      const first = changed[0];
      assert(first);
      first[first.length - 1] = first.readUInt8(first.length - 1) ^ 1;
      for (const guard of ["beforeSigning", "afterSigning"] as const) {
        await assert.rejects(resumed[guard](request, "counts"), mismatch);
        await assert.rejects(resumed[guard](request, "counts", []), mismatch);
        await assert.rejects(resumed[guard](request, "counts", changed), mismatch);
      }
      // A well-framed batch cannot skip an append or replace a saved pair.
      await assert.rejects(
        resumed.save("counts", request, Buffer.concat([first, first])),
        mismatch,
      );
      assert.deepEqual(ledger.snapshot(), pending);
      if (ordinal === 0) {
        // Keep the exact second statement and a matching attachment, but
        // no valid signature. Reject it before trying to append anything.
        await assert.rejects(
          prepareGuardedTally(
            pins,
            frozen,
            {
              ...disabled,
              async count(next) {
                assert.notDeepEqual(next, messages[0]);
                const row = await setupReport(
                  pins,
                  "attach-record",
                  Buffer.concat([frame(next), frame(Buffer.alloc(19629))]),
                );
                return {
                  entry: operatorBytes(row["entry"], 65535),
                  body: operatorBytes(row["body"], 1048576),
                };
              },
            },
            { ...resumed, appendCount: unexpected },
            unexpected,
          ),
          { message: "row.signature" },
        );
        assert.deepEqual(ledger.snapshot(), pending);
      }
    }
    await dropAck("count-witness", (port, fresh) =>
      prepareGuardedTally(
        pins,
        frozen,
        fresh ? { ...disabled, witness: (bytes) => tallyOps.witness(bytes) } : disabled,
        port,
        unexpected,
      ),
    );
    const recover = () => prepareGuardedTally(pins, frozen, disabled, resumed, unexpected);
    assert.deepEqual(await recover(), { closed, tally });
    assert.deepEqual(probed, closeStages.slice(1));
    const final = ledger.snapshot();
    assert.equal(final.serial, 21);
    const committedTally = primary.rows;
    for (const stage of ["count-witness", "counts", "guardians"] as const) {
      assert.deepEqual(final[stage], { ...committedTally[stage], acknowledged: true });
      primary.rows = { ...primary.rows, [stage]: null };
      await assert.rejects(recover(), mismatch);
      assert.deepEqual(ledger.snapshot(), final);
    }
    primary.rows = committedTally;
    assert.deepEqual(await recover(), { closed, tally });

    // Fork the acknowledged close in memory. Lose authority at successive
    // callback boundaries, or let another caller win during the first count.
    const order = ["guardians", "counts", "counts", "count-witness"] as const;
    for (const stop of [0, 1, "between", 2, 3, "race"] as const) {
      const fork = new Primary(ledger.id, authority.id);
      fork.rows = copyClosePrimary(saved);
      let state = copyClose(all);
      let active = authority.snapshot();
      const fence = () => {
        active = advanceCustody(active, { kind: "fence" });
      };
      const port = guardedVotingJournal(
        fork,
        { id: authority.id, snapshot: () => active },
        {
          id: ledger.id,
          reservationId: ledger.reservationId,
          snapshot: () => copyClose(state),
          change(prior, action) {
            assert.deepEqual(prior, state);
            state = advanceClose(state, active, action);
            return copyClose(state);
          },
        },
      );
      let issued = 0;
      let refused = false;
      function reply<T>(value: T) {
        assert(!fork.locked && !active.fenced);
        if (issued++ === stop) fence();
        return value;
      }
      const guarded: VotingJournal = {
        ...port,
        async beforeSigning(key, stage, prior) {
          assert.equal(stage, order[issued]);
          assert.deepEqual(key, committedTally[stage]?.request);
          if (active.fenced) {
            assert.equal(stop, "between");
            refused = true;
          }
          if (stage === "counts") assert.deepEqual(prior, counts.slice(0, issued - 1).map(pairOf));
          await port.beforeSigning(key, stage, prior);
          assert(!active.fenced);
        },
        async afterSigning(key, stage, prior) {
          assert.equal(stage, order[issued - 1]);
          assert.deepEqual(key, committedTally[stage]?.request);
          if (active.fenced || (stop === "race" && issued === 2)) refused = true;
          if (stage === "counts") assert.deepEqual(prior, counts.slice(0, issued - 2).map(pairOf));
          await port.afterSigning(key, stage, prior);
          assert(!refused);
        },
        async appendCount(key, prior, pair) {
          assert(typeof port.appendCount === "function");
          await port.appendCount(key, prior, pair);
          if (stop === "between" && issued === 2) fence();
        },
      };
      const guardian = committedTally.guardians;
      const witness = committedTally["count-witness"];
      assert(guardian && witness);
      await assert.rejects(
        prepareGuardedTally(
          pins,
          frozen,
          {
            ...disabled,
            async count(bytes) {
              const index = issued - 1;
              assert.deepEqual(bytes, messages[index]);
              const row = counts[index];
              assert(row);
              if (stop === "race" && index === 0) {
                const loser = await operators.count(bytes);
                assert.notDeepEqual(loser, row);
                assert(typeof port.appendCount === "function" && committedTally.counts);
                await port.appendCount(committedTally.counts.request, [], pairOf(row));
                return reply(loser);
              }
              return reply(row);
            },
            witness: () => reply(witness.response),
          },
          guarded,
          () => reply(guardian.response),
        ),
        mismatch,
      );
      assert(refused);
      if (stop === "race") {
        assert(!active.fenced);
        assert.equal(issued, 2);
        const first = counts[0];
        const second = counts[1];
        assert(first && second && typeof port.appendCount === "function" && committedTally.counts);
        assert.deepEqual(state.countPrefix, [pairOf(first)]);
        assert.equal(fork.rows.counts, null);
        await assert.rejects(
          port.appendCount(committedTally.counts.request, [], pairOf(first)),
          mismatch,
        );
        let retryCalls = 0;
        const recovered = await prepareGuardedTally(
          pins,
          frozen,
          {
            ...disabled,
            count(bytes) {
              retryCalls++;
              assert.deepEqual(bytes, messages[1]);
              return second;
            },
            witness: () => witness.response,
          },
          port,
          unexpected,
        );
        assert.equal(retryCalls, 1);
        assert.deepEqual(recovered, { closed, tally });
        assert.deepEqual(fork.rows, committedTally);
        continue;
      }
      assert(active.fenced);
      const index = stop === "between" ? 1 : stop;
      const stage = order[index];
      assert.equal(issued, index + 1);
      assert.equal(state.serial, 3 * closeStages.indexOf(stage) + 1);
      assert.equal(state[stage]?.response, null);
      assert.equal(fork.rows[stage], null);
      assert.deepEqual(
        state.countPrefix,
        stop === "between" || stop === 2 ? counts.slice(0, 1).map(pairOf) : [],
      );
    }
    authority.change(authority.snapshot(), { kind: "fence" });
    await assert.rejects(retry(), mismatch);

    // Fence the second writer while a genuine signature is in flight.
    const second = openSqliteCloseCustody(join(dir, "second.sqlite"), pins, other, true);
    try {
      const delayed = new Primary(second.id, other.id);
      const pending = guardedVotingJournal(delayed, other, second);
      await assert.rejects(
        prepareCanvass(
          pins,
          frozen,
          "external",
          async (bytes) => {
            assert(!delayed.locked);
            assert.equal(second.snapshot().serial, 4);
            const reply = await operators.voting(bytes);
            other.change(other.snapshot(), { kind: "fence" });
            return reply;
          },
          pending,
        ),
        mismatch,
      );
      assert(other.snapshot().fenced);
      assert(delayed.rows.freeze);
      assert.equal(delayed.rows.voting, null);
    } finally {
      second.close();
    }
  } finally {
    ledger.close();
    authority.close();
    other.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Guarded tally checked per-contest recovery, fencing, lost acknowledgements and rollback.",
);
