// The same real signed closes run against SQLite and PostgreSQL. Each
// recorder has its own handles to the same reservation, prefix and ledger.
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  checkClose,
  prepareCanvassClose,
  prepareVotingClose,
  proposeClose,
  type SignedRow,
} from "../remote/format2/close.ts";
import type { CloseStage } from "../remote/format2/close-custody.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { closeContext } from "../remote/format2/finalize.ts";
import type { Operators } from "../remote/format2/operator.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { frame, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { scheduledElection } from "./recording-window.ts";

export interface JournalRow {
  stage: CloseStage | "counts";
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
  corruptWitnessWrite(enable: boolean): void | Promise<void>;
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

export async function guardedCanvass(backend: string, dir: string, open: Open): Promise<void> {
  const { pins, history, operators } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const first = await prepareVotingClose(pins, history);
  const context = closeContext(pins, head, "external");
  function row(stage: CloseStage, message: Buffer, bytes: Buffer) {
    return {
      stage,
      request: Buffer.concat([context, frame(Buffer.from(stage)), frame(message)]),
      response: bytes,
    };
  }
  async function session(writer: string, create = false) {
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
    const store = withRetention(db.raw, pins, prefix);
    assert(typeof store.bindClose === "function" && typeof store.prepareClosed === "function");
    if (create) assert.deepEqual(await store.freeze(head), { ...head, history });
    const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority, create);
    if (create) await store.bindClose(head, ledger);
    const prepare = store.prepareClosed.bind(store);
    return {
      ...db,
      store,
      ledger,
      run: (ops: Signers = blocked) => prepare(head, ledger, "external", ops),
      async close() {
        store.close();
        ledger.close();
        prefix.close();
        authority.close();
        await db.close();
      },
    };
  }

  async function exercise(writer: string, race: boolean) {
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
      assert.equal(state.serial, complete ? 12 : 11);
      assert.equal(primary.length, complete ? 4 : 3);
      assert.equal(expected.length, 4);
      for (const { stage, request, response } of expected) {
        const acknowledged = complete || stage !== "close-witness";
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

    const initial = await session(writer, true);
    try {
      if (race) {
        const peer = await session(writer);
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
        await initial.corruptWitnessWrite(true);
        try {
          await assert.rejects(initial.run(signers), mismatch);
        } finally {
          await initial.corruptWitnessWrite(false);
        }
        assert.deepEqual(calls, ["voting", "canvass", "close-witness"]);
        await check(initial, false);
      }
    } finally {
      await initial.close();
    }

    assert(closed && closed.subarray(0, 4).equals(Buffer.from("SVT1")));
    const reopened = await session(writer);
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
        reopened.store.prepareClosed(head, reopened.ledger, "rehearsal", blocked),
        mismatch,
      );
      // An unexpected fifth stage must not be filtered out during replay.
      await reopened.restore({ stage: "counts", request: Buffer.of(1), response: Buffer.of(1) });
      await assert.rejects(reopened.run(), mismatch);
      assert.equal((await reopened.rows()).length, 5);
      await reopened.remove("counts");
      await reopened.remove("voting");
      await assert.rejects(reopened.run(), mismatch);
      assert.deepEqual(reopened.ledger.snapshot(), complete);
      assert.equal((await reopened.rows()).length, 3);
    } finally {
      await reopened.close();
    }
  }
  await exercise(writers[0], true);
  await exercise(writers[1], false);
  console.log(
    backend,
    "verified four guarded close stages, competing canvass signatures, rollback and restart without signing.",
  );
}
