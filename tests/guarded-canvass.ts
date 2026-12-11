// The same real signed closes run against SQLite and PostgreSQL. Each
// recorder has its own handles to the same reservation, prefix and ledger.
import assert from "node:assert/strict";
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
import type { CloseStage } from "../remote/format2/close-custody.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { closeContext } from "../remote/format2/finalize.ts";
import type { Guardians, Operators } from "../remote/format2/operator.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { frame, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { finishSum, prepareSum, rehearseSum } from "../remote/format2/sum.ts";
import { encode } from "./reference/cbor.ts";
import { scheduledElection } from "./recording-window.ts";

export interface JournalRow {
  stage: CloseStage;
  request: Buffer;
  response: Buffer;
}
type Open = (
  path: string,
  pins: Pins,
  initial: Buffer | undefined,
  binding: CustodyBinding,
) => Promise<{
  raw: RecordingStore;
  rows(): JournalRow[] | Promise<JournalRow[]>;
  refuseOrdinaryReplay(history: Buffer): Promise<void>;
  corruptWrite(stage?: "close-witness" | "counts" | "count-witness"): void | Promise<void>;
  remove(stage: JournalRow["stage"]): void | Promise<void>;
  restore(row: JournalRow): void | Promise<void>;
  close(): void | Promise<void>;
}>;
type Signers = Pick<Operators, "voting" | "canvass" | "witness">;
const mismatch = { message: "custody-mismatch" };
function unexpected(): never {
  throw Error("unexpected signer");
}
const blocked = { voting: unexpected, canvass: unexpected, witness: unexpected, count: unexpected };
function signedBytes(row: SignedRow) {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

export const writers: readonly [string, string] = ["sv_canvass_race", "sv_canvass_restore"];

export async function guardedCanvass(
  backend: "SQLite" | "PostgreSQL",
  dir: string,
  open: Open,
): Promise<void> {
  const { pins, history, operators } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const first = await prepareVotingClose(pins, history);
  async function exercise(writer: string, race: boolean) {
    const mode = race ? "rehearsal" : "external";
    const replayGuardians = race ? "rehearsal" : unexpected;
    const context = closeContext(pins, head, mode);
    function row(stage: CloseStage, message: Buffer, bytes: Buffer) {
      return {
        stage,
        request: Buffer.concat([context, frame(Buffer.from(stage)), frame(message)]),
        response: bytes,
      };
    }
    async function session(create = false) {
      const path = join(dir, writer);
      const initial = create ? history : undefined;
      const authority = openSqliteCustody(
        path + ".authority",
        pins,
        create ? { writer, head } : undefined,
      );
      const prefix = await openPrefix(path + ".prefix", pins, initial);
      const db = await open(path, pins, initial, { writer, authority });
      assert.equal(db.raw.prepareClosed, undefined);
      assert.equal(db.raw.prepareTally, undefined);
      const store = withRetention(db.raw, pins, prefix);
      assert(typeof store.bindClose === "function" && typeof store.prepareClosed === "function");
      if (create) assert.deepEqual(await store.freeze(head), { ...head, history });
      const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority, create);
      if (create) await store.bindClose(head, ledger);
      const prepare = store.prepareClosed.bind(store);
      assert(typeof store.prepareTally === "function");
      const tally = store.prepareTally.bind(store);
      return {
        ...db,
        store,
        ledger,
        run: (ops: Signers = blocked) => prepare(head, ledger, mode, ops),
        tally: (ops: Operators = blocked, guardians: Guardians | "rehearsal" = replayGuardians) =>
          tally(head, ledger, guardians, ops),
        async close() {
          store.close();
          ledger.close();
          prefix.close();
          authority.close();
          await db.close();
        },
      };
    }

    const expected = [row("freeze", history, Buffer.of(1))];
    const calls: string[] = [];
    let vote: SignedRow | undefined;
    let canvass: SignedRow | undefined;
    let closed: Buffer | undefined;
    const signers: Signers = {
      async voting(message) {
        calls.push("voting");
        assert.deepEqual(message, first);
        vote = await operators.voting(message);
        expected.push(row("voting", message, signedBytes(vote)));
        return vote;
      },
      async canvass(message) {
        calls.push("canvass");
        assert(vote);
        assert.deepEqual(message, await prepareCanvassClose(pins, history, vote));
        canvass = await operators.canvass(message);
        expected.push(row("canvass", message, signedBytes(canvass)));
        return canvass;
      },
      async witness(message) {
        calls.push("close-witness");
        assert(vote && canvass);
        assert.deepEqual(message, await proposeClose(pins, history, vote, canvass));
        const note = Buffer.from(await operators.witness(message));
        expected.push(row("close-witness", message, note));
        closed = await checkClose(pins, history, vote, canvass, note);
        return note;
      },
    };
    async function check(db: Awaited<ReturnType<typeof session>>, complete: boolean) {
      const primary = await db.rows();
      const state = db.ledger.snapshot();
      assert.equal(state.serial, 3 * expected.length - Number(!complete));
      assert.equal(primary.length, expected.length - Number(!complete));
      for (const { stage, request, response } of expected) {
        const acknowledged = complete || stage !== expected.at(-1)?.stage;
        const label = backend + " " + writer + " " + stage;
        const saved = state[stage];
        assert(saved && saved.request.equals(request) && saved.response?.equals(response), label);
        assert.equal(saved.acknowledged, acknowledged, label);
        const installed = primary.find((x) => x.stage === stage);
        if (acknowledged)
          assert(installed?.request.equals(request) && installed.response.equals(response), label);
        else assert.equal(installed, undefined, label);
      }
    }

    const initial = await session(true);
    try {
      if (race) {
        const peer = await session();
        try {
          // Delay a valid canvass candidate until the other recorder has
          // committed a different close and its exact witnessed checkpoint.
          const late = await initial.run({
            voting: signers.voting,
            async canvass(message) {
              calls.push("delayed");
              const loser = await operators.canvass(message);
              const winner = await peer.run({ ...signers, voting: unexpected });
              assert(vote && canvass && closed);
              assert.deepEqual(winner, closed);
              assert.notDeepEqual(
                await proposeClose(pins, history, vote, loser),
                await proposeClose(pins, history, vote, canvass),
              );
              await check(initial, true);
              return loser;
            },
            witness: unexpected,
          });
          assert.deepEqual(late, closed);
          assert.deepEqual(calls, ["voting", "delayed", "canvass", "close-witness"]);
          await check(peer, true);
        } finally {
          await peer.close();
        }
      } else {
        // An AFTER INSERT trigger changes an earlier response. The witness
        // winner survives independently, but both primary changes must abort.
        await initial.corruptWrite("close-witness");
        try {
          await assert.rejects(initial.run(signers), mismatch);
        } finally {
          await initial.corruptWrite();
        }
        assert.deepEqual(calls, ["voting", "canvass", "close-witness"]);
        await check(initial, false);
      }
    } finally {
      await initial.close();
    }

    assert(closed && closed.subarray(0, 4).equals(Buffer.from("SVT1")));
    const reopened = await session();
    try {
      if (!race) {
        const retained = reopened.ledger.snapshot();
        const prior = expected.find((r) => r.stage === "canvass");
        assert(prior);
        await reopened.remove("canvass");
        await assert.rejects(reopened.run(), mismatch);
        assert.deepEqual(reopened.ledger.snapshot(), retained);
        assert.equal((await reopened.rows()).length, 2);
        // Only the test owner restores the acknowledged predecessor.
        await reopened.restore(prior);
      }
      const replayed = await reopened.run();
      assert(replayed.equals(closed));
      replayed.fill(0);
      assert((await reopened.run()).equals(closed));
      await check(reopened, true);
      await assert.rejects(reopened.store.finalize(head, blocked, unexpected), {
        message: "custody-unsupported",
      });
      const complete = reopened.ledger.snapshot();
      assert(typeof reopened.store.prepareClosed === "function");
      await assert.rejects(
        reopened.store.prepareClosed(
          head,
          reopened.ledger,
          race ? "external" : "rehearsal",
          blocked,
        ),
        mismatch,
      );
      // Counts without an acknowledged guardian response must never be accepted.
      await reopened.restore({ stage: "counts", request: Buffer.of(1), response: Buffer.of(1) });
      await assert.rejects(reopened.run(), mismatch);
      await assert.rejects(reopened.tally(), mismatch);
      assert.equal((await reopened.rows()).length, 5);
      await reopened.remove("counts");
      assert.deepEqual(reopened.ledger.snapshot(), complete);
    } finally {
      await reopened.close();
    }

    // This scheduled election has one contest and zero turnout. An external
    // guardian must supply the canonical empty group list for that contest.
    const source = closed;
    const request = await prepareSum(pins, source);
    assert.deepEqual(request.contests, [{ id: "city", groups: [] }]);
    const answer = encode({ depth: 16, size: 1024 }, [["city", []]]);
    assert(answer.ok);
    const packet = Buffer.from(answer.bytes);
    const sum = race ? await rehearseSum(pins, source) : await finishSum(pins, source, packet);
    const [statement] = sum.statements;
    assert(statement && sum.statements.length === 1);
    const batch = frame(statement);
    expected.push(row("guardians", source, race ? batch : packet));
    const tallyCalls: string[] = [];
    const guardians: Guardians = (input) => {
      tallyCalls.push("guardians");
      assert.deepEqual(input, request);
      return packet;
    };
    let signed: SignedRow | undefined;
    let tally: Buffer | undefined;
    const count: Operators["count"] = async (message) => {
      tallyCalls.push("counts");
      assert.deepEqual(message, statement);
      signed = await operators.count(message);
      expected.push(row("counts", batch, signedBytes(signed)));
      return signed;
    };
    const witness: Operators["witness"] = async (message) => {
      tallyCalls.push("count-witness");
      assert(signed);
      assert.deepEqual(message, await proposeCount(pins, source, [signed]));
      const signature = Buffer.from(await operators.witness(message));
      expected.push(row("count-witness", message, signature));
      tally = await checkCount(pins, source, signature, [signed]);
      return signature;
    };

    const counting = await session();
    try {
      if (race) {
        // The peer advances the verified prefix while the first signer is
        // outstanding. Discard the delayed candidate and retry from custody.
        const peer = await session();
        try {
          await assert.rejects(
            counting.tally({
              ...blocked,
              async count(message) {
                tallyCalls.push("delayed");
                assert.deepEqual(message, statement);
                const loser = await operators.count(message);
                const winner = await peer.tally({ ...blocked, count, witness });
                assert(signed && tally && winner.tally.equals(tally));
                assert.notDeepEqual(
                  await proposeCount(pins, source, [loser]),
                  await proposeCount(pins, source, [signed]),
                );
                await check(counting, true);
                return loser;
              },
            }),
            mismatch,
          );
          const retry = await counting.tally();
          assert(tally && retry.closed.equals(source) && retry.tally.equals(tally));
          assert.deepEqual(tallyCalls, ["delayed", "counts", "count-witness"]);
        } finally {
          await peer.close();
        }
      } else {
        // Invalid external shares leave just the request. Never fall back
        // to the rehearsal path or dispatch a count signer on this attempt.
        await assert.rejects(
          counting.tally(blocked, () => Buffer.of(0x80)),
          /tally.rows/,
        );
        assert.equal(counting.ledger.snapshot().guardians?.response, null);
        assert.equal((await counting.rows()).length, 4);
        await assert.rejects(counting.tally(blocked, "rehearsal"), mismatch);
        await counting.corruptWrite("counts");
        try {
          await assert.rejects(counting.tally({ ...blocked, count }, guardians), mismatch);
        } finally {
          await counting.corruptWrite();
        }
        assert.deepEqual(tallyCalls, ["guardians", "counts"]);
        await check(counting, false);
      }
    } finally {
      await counting.close();
    }

    async function refuseMissing(db: Awaited<ReturnType<typeof session>>, stage: CloseStage) {
      const saved = db.ledger.snapshot();
      const prior = expected.find((x) => x.stage === stage);
      assert(prior && saved[stage]?.acknowledged);
      await db.remove(stage);
      const cut = await db.rows();
      await assert.rejects(db.tally(), mismatch);
      assert.deepEqual(await db.rows(), cut);
      assert.deepEqual(db.ledger.snapshot(), saved);
      await db.restore(prior);
    }

    if (!race) {
      const pending = await session();
      try {
        await refuseMissing(pending, "guardians");
        await pending.corruptWrite("count-witness");
        try {
          // SQLite compares bytes at write time. PostgreSQL reaches the shared
          // frame check, where the trigger’s single zero byte is an invalid batch.
          await assert.rejects(pending.tally({ ...blocked, witness }), {
            message: backend === "SQLite" ? "custody-mismatch" : "invalid-custody",
          });
        } finally {
          await pending.corruptWrite();
        }
        assert.deepEqual(tallyCalls, ["guardians", "counts", "count-witness"]);
        await check(pending, false);
      } finally {
        await pending.close();
      }
    }
    assert(tally && expected.length === 7);
    const finish = await session();
    try {
      if (!race) {
        await refuseMissing(finish, "counts");
        // Model the instant after the seventh primary commit but before
        // its independent acknowledgement. Ordinary replay has no authority
        // to release the tally even with every signed byte in the primary.
        const finalRow = expected.at(-1);
        assert(finalRow?.stage === "count-witness");
        await finish.restore(finalRow);
        const unacknowledged = finish.ledger.snapshot();
        const primary = await finish.rows();
        assert.equal(primary.length, 7);
        assert.equal(unacknowledged.serial, 20);
        assert.equal(unacknowledged["count-witness"]?.acknowledged, false);
        for (const view of [finish.raw, finish.store]) {
          await assert.rejects(view.finalize(head, blocked, replayGuardians), {
            message: "custody-unsupported",
          });
        }
        await finish.refuseOrdinaryReplay(history);
        assert.deepEqual(await finish.rows(), primary);
        assert.deepEqual(finish.ledger.snapshot(), unacknowledged);
        await finish.remove("count-witness");
      }
      const result = await finish.tally();
      assert(result.closed.equals(source) && result.tally.equals(tally));
      await check(finish, true);
      await finish.refuseOrdinaryReplay(history);
      result.closed.fill(0);
      result.tally.fill(0);
      const replay = await finish.tally();
      assert(replay.closed.equals(source) && replay.tally.equals(tally));
      await refuseMissing(finish, "count-witness");
      const complete = finish.ledger.snapshot();
      await finish.remove("voting");
      await assert.rejects(finish.run(), mismatch);
      await assert.rejects(finish.tally(), mismatch);
      assert.deepEqual(finish.ledger.snapshot(), complete);
      assert.equal((await finish.rows()).length, 6);
    } finally {
      await finish.close();
    }
  }
  await exercise(writers[0], true);
  await exercise(writers[1], false);
  console.log(
    backend,
    "verified seven guarded stages, competing canvass and count signatures, external guardians, rollback and restart without re-signing.",
  );
}
