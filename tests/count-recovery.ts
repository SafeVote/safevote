// Both backends use the real independent ledger. Lose the reply from each
// durable append, then reopen every store with earlier signers disabled.
import assert from "node:assert/strict";
import { join } from "node:path";
import { checkCount, proposeCount, type SignedRow } from "../remote/format2/close.ts";
import type { Ledger } from "../remote/format2/close-dispatch.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { closeContext, type Mode } from "../remote/format2/finalize.ts";
import type { Operators } from "../remote/format2/operator.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { frame, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { finishSum, prepareSum, rehearseSum } from "../remote/format2/sum.ts";
import { item } from "./helpers.ts";
import { twoContestFixture } from "./two-contest-fixture.ts";

export const writers: readonly [string, string] = ["sv_count_external", "sv_count_rehearsal"];
export interface JournalRow {
  stage: string;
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
  close(): void | Promise<void>;
}>;

function unexpected(): never {
  throw Error("unexpected signer");
}
const blocked: Operators = {
  voting: unexpected,
  canvass: unexpected,
  count: unexpected,
  witness: unexpected,
};
function pair(row: SignedRow) {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

export async function countRecovery(backend: string, dir: string, open: Open): Promise<void> {
  async function run(writer: string, mode: Mode) {
    const { pins, history, operators, guardians } = await twoContestFixture();
    const head = await verifyHead(pins, history);
    const path = join(dir, writer);
    const replay = mode === "external" ? unexpected : "rehearsal";
    async function session(create = false) {
      const initial = create ? history : undefined;
      const authority = openSqliteCustody(
        path + ".authority",
        pins,
        create ? { writer, head } : undefined,
      );
      const prefix = await openPrefix(path + ".prefix", pins, initial);
      const db = await open(path, pins, initial, { writer, authority });
      const store = withRetention(db.raw, pins, prefix);
      assert(
        typeof store.bindClose === "function" &&
          typeof store.prepareClosed === "function" &&
          typeof store.prepareTally === "function",
      );
      if (create) await store.freeze(head);
      const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority, create);
      if (create) await store.bindClose(head, ledger);
      return {
        ledger,
        rows: () => db.rows(),
        prepareClosed: store.prepareClosed.bind(store),
        prepareTally: store.prepareTally.bind(store),
        async close() {
          store.close();
          ledger.close();
          prefix.close();
          authority.close();
          await db.close();
        },
      };
    }

    const setup = await session(true);
    let closed: Buffer;
    try {
      closed = await setup.prepareClosed(head, setup.ledger, mode, operators);
    } finally {
      await setup.close();
    }
    const sum =
      mode === "external"
        ? await finishSum(pins, closed, await guardians(await prepareSum(pins, closed)))
        : await rehearseSum(pins, closed);
    assert.equal(sum.statements.length, 2);
    const request = Buffer.concat([
      closeContext(pins, head, mode),
      frame(Buffer.from("counts")),
      frame(Buffer.concat(sum.statements.map((statement) => frame(statement)))),
    ]);
    const signed: SignedRow[] = [];
    let guardianCalls = 0;
    const invoke =
      mode === "external"
        ? (input: Parameters<typeof guardians>[0]) => {
            guardianCalls++;
            return guardians(input);
          }
        : "rehearsal";

    async function progress(db: Awaited<ReturnType<typeof session>>) {
      const saved = db.ledger.snapshot();
      assert.equal(saved.serial, 16);
      assert.deepEqual(saved.countPrefix, signed.map(pair));
      assert.deepEqual(saved.counts, { request, response: null, acknowledged: false });
      assert.equal(saved["count-witness"], null);
      const rows = await db.rows();
      assert.deepEqual(
        rows.map((row) => row.stage),
        ["canvass", "close-witness", "freeze", "guardians", "voting"],
      );
    }

    for (const index of [0, 1]) {
      const db = await session();
      try {
        if (index) await progress(db);
        const interrupted: Ledger = {
          ...db.ledger,
          change(prior, action) {
            const next = db.ledger.change(prior, action);
            if (action.kind === "append") {
              assert.equal(next.countPrefix.length, index + 1);
              throw Error("lost-append-reply");
            }
            return next;
          },
        };
        await assert.rejects(
          db.prepareTally(head, interrupted, index ? replay : invoke, {
            ...blocked,
            async count(message) {
              assert.equal(signed.length, index);
              assert.deepEqual(message, item(sum.statements, index));
              const row = await operators.count(message);
              signed.push(row);
              return row;
            },
          }),
          { message: "lost-append-reply" },
        );
        assert.equal(signed.length, index + 1);
        await progress(db);
      } finally {
        await db.close();
      }
    }

    const batch = Buffer.concat(signed.map(pair));
    const checkpoint = await proposeCount(pins, closed, signed);
    const complete = await session();
    let tally: Buffer | undefined;
    try {
      await progress(complete);
      const result = await complete.prepareTally(head, complete.ledger, replay, {
        ...blocked,
        async witness(message) {
          assert.equal(tally, undefined);
          assert.deepEqual(message, checkpoint);
          const state = complete.ledger.snapshot();
          assert.equal(state.serial, 19);
          assert.deepEqual(state.countPrefix, []);
          assert.deepEqual(state.counts, { request, response: batch, acknowledged: true });
          const primary = await complete.rows();
          assert.equal(primary.length, 6);
          assert.deepEqual(
            primary.filter((row) => row.stage === "counts"),
            [{ stage: "counts", request, response: batch }],
          );
          const note = await operators.witness(message);
          tally = await checkCount(pins, closed, note, signed);
          return note;
        },
      });
      assert(tally && result.tally.equals(tally) && result.closed.equals(closed));
    } finally {
      await complete.close();
    }

    const reopened = await session();
    try {
      const saved = reopened.ledger.snapshot();
      assert.equal(saved.serial, 21);
      assert.deepEqual(saved.countPrefix, []);
      const rows = await reopened.rows();
      assert.equal(rows.length, 7);
      assert.deepEqual(
        rows.filter((row) => row.stage === "counts"),
        [{ stage: "counts", request, response: batch }],
      );
      const result = await reopened.prepareTally(head, reopened.ledger, replay, blocked);
      assert(result.tally.equals(tally) && result.closed.equals(closed));
      assert.deepEqual(await reopened.rows(), rows);
      assert.deepEqual(reopened.ledger.snapshot(), saved);
      assert.equal(guardianCalls, Number(mode === "external"));
    } finally {
      await reopened.close();
    }
  }
  await run(writers[0], "external");
  await run(writers[1], "rehearsal");
  console.log(
    backend,
    "recovered both signed contests across interrupted appends in both guardian modes and replayed one complete counts row without signing.",
  );
}
