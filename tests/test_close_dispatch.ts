// Real frozen election, signer and independent SQLite journals. The primary
// double can fail a commit or restore a prior cut without changing custody.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareCanvassClose, prepareVotingClose } from "../remote/format2/close.ts";
import {
  guardedVotingJournal,
  type ClosePair,
  type ClosePrimary,
  type ClosePrimaryStore,
  type CloseStage,
} from "../remote/format2/close-dispatch.ts";
import { closeContext, prepareCanvass, type VotingJournal } from "../remote/format2/finalize.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { setupTestElection } from "./setup-election.ts";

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

  rows: ClosePrimary = { freeze: null, voting: null };
  locked = false;
  beforeCommit?: (stage: CloseStage, pair: ClosePair) => void;

  async atomic<T>(
    work: (rows: ClosePrimary, insert: (stage: CloseStage, pair: ClosePair) => void) => T,
  ): Promise<T> {
    assert(!this.locked);
    this.locked = true;
    try {
      const { freeze, voting } = this.rows;
      const next = { ...this.rows };
      const result = work(
        { freeze: freeze && copy(freeze), voting: voting && copy(voting) },
        (stage, pair) => {
          assert.equal(next[stage], null);
          next[stage] = copy(pair);
        },
      );
      for (const stage of ["freeze", "voting"] as const) {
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

const { pins, history, operators } = await setupTestElection();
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
      await assert.rejects(prepareCanvass(pins, frozen, "rehearsal", unexpected, wrong), mismatch);
      assert.deepEqual(changed.rows, { freeze: null, voting: null });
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
    // Probe the journal directly between the freeze acknowledgement and
    // the first voting intent. Neither refusal may occupy the empty slot.
    const probe: VotingJournal = {
      ...journal,
      async read(stage, request) {
        if (stage === "voting") {
          const before = ledger.snapshot();
          assert.equal(before.serial, 3);
          assert.equal(before.voting, null);
          const tag = frame(Buffer.from("voting"));
          for (const bad of [
            Buffer.concat([closeContext(pins, head, "external"), tag, frame(statement)]),
            Buffer.concat([closeContext(pins, head, "rehearsal"), tag, Buffer.alloc(4)]),
          ]) {
            await assert.rejects(journal.read("voting", bad), mismatch);
            assert.deepEqual(ledger.snapshot(), before);
            assert.equal(primary.rows.voting, null);
          }
        }
        return journal.read(stage, request);
      },
    };
    await assert.rejects(prepareCanvass(pins, frozen, "rehearsal", sign, probe), {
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
    const resumed = guardedVotingJournal(primary, authority, ledger);
    await assert.rejects(prepareCanvass(pins, frozen, "external", unexpected, resumed), mismatch);
    assert.deepEqual(primary.rows, incomplete);
    assert.deepEqual(ledger.snapshot(), retained);
    const retry = () => prepareCanvass(pins, frozen, "rehearsal", unexpected, resumed);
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
          "rehearsal",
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
  "Guarded voting close retained the signed winner across interruption and refused rollback and fencing.",
);
