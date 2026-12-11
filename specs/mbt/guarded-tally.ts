// Compare the three stages after an acknowledged close. Lean verifies a
// fresh two-contest fixture. Only the primary and reservation are symbolic.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCount, proposeCount, type SignedRow } from "../../remote/format2/close.ts";
import { emptyClosePrimary } from "../../remote/format2/close-custody.ts";
import {
  guardedVotingJournal,
  type ClosePrimaryStore,
} from "../../remote/format2/close-dispatch.ts";
import {
  closeContext,
  prepareClosed,
  prepareGuardedTally,
  type VotingJournal,
} from "../../remote/format2/finalize.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { advanceCustody, initialCustody } from "../../remote/format2/reservation-custody.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { finishSum } from "../../remote/format2/sum.ts";
import { item } from "../../tests/helpers.ts";
import { twoContestFixture } from "../../tests/two-contest-fixture.ts";
import { trace } from "./trace.ts";

const { pins, history, operators, guardians } = await twoContestFixture();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const intent = advanceCustody(initialCustody(pins, "writer", head), { kind: "begin-freeze", head });
const context = closeContext(pins, head, "external");
const dir = mkdtempSync(join(tmpdir(), "sv-tally-"));
const mismatch = { message: "custody-mismatch" };
let compared = 0;
const pack = (rows: SignedRow[]) =>
  Buffer.concat(rows.flatMap((row) => [frame(row.entry), frame(row.body)]));

async function replay(name: "race" | "once" | "early" | "release") {
  const steps = trace(dir, "guarded-tally", "guardedTally", name + "Test");
  const path = join(dir, name);
  let custody = advanceCustody(intent, { kind: "acknowledge-freeze", head });
  const authority = { id: "22".repeat(32), snapshot: () => custody };
  let ledger = openSqliteCloseCustody(path, pins, authority, true);
  let primary = emptyClosePrimary();
  let index = 0;
  let local = "";
  let verified = false;
  let dropped = false;
  let statements: readonly Buffer[] = [];
  const candidates: SignedRow[] = [];
  const rival: SignedRow[] = [];
  let checkpoint: Buffer;
  let closed: Buffer;
  let note: Buffer | undefined;

  function compare(event: string, state = ledger.snapshot()) {
    const batch = rival.length ? "B" : "A";
    const stage = state.counts?.acknowledged
      ? "count-witness"
      : state.guardians?.acknowledged
        ? "counts"
        : "guardians";
    const slot = state[stage];
    const request = stage === "guardians" ? "closed" : stage === "counts" ? "both" : "W" + batch;
    const response = stage === "guardians" ? "G" : stage === "counts" ? batch : "N";
    if (slot) {
      const raw =
        stage === "guardians"
          ? closed
          : stage === "counts"
            ? Buffer.concat(statements.map((x) => frame(x)))
            : checkpoint;
      assert.deepEqual(
        slot.request,
        Buffer.concat([context, frame(Buffer.from(stage)), frame(raw)]),
      );
      if (primary[stage])
        assert.deepEqual(primary[stage], { request: slot.request, response: slot.response });
    }
    assert.deepEqual(
      {
        guardians: !!state.guardians?.acknowledged,
        batch: state.counts?.acknowledged ? batch : "",
        intent: slot ? request : "",
        local,
        winner: slot?.response ? response : "",
        verified,
        primary: primary[stage] ? response : "",
        ack: slot?.acknowledged ?? false,
        status: custody.fenced ? "fenced" : "active",
        event,
      },
      item(steps, index),
      name + " " + String(index),
    );
    index++;
    compared++;
  }
  const store: ClosePrimaryStore = {
    id: ledger.id,
    reservationId: authority.id,
    head,
    pins,
    historyDigest: createHash("sha256").update(history).digest("hex"),
    async atomic(work) {
      const next = { ...primary };
      const result = work({ ...primary }, (stage, pair) => {
        assert.equal(next[stage], null);
        next[stage] = pair;
      });
      const installed =
        next.guardians !== primary.guardians ||
        next.counts !== primary.counts ||
        next["count-witness"] !== primary["count-witness"];
      primary = next;
      if (installed) compare("install");
      return result;
    },
  };
  function execute() {
    const dispatch = guardedVotingJournal(store, authority, {
      ...ledger,
      change(prior, action) {
        if (name === "early" && action.kind === "acknowledge" && action.stage === "count-witness") {
          dropped = true;
          return prior;
        }
        return ledger.change(prior, action);
      },
    });
    const journal: VotingJournal = {
      ...dispatch,
      async read(stage, key) {
        const row = await dispatch.read(stage, key);
        if (!row) compare("intent");
        return row;
      },
      async afterSigning(key, stage) {
        await dispatch.afterSigning(key, stage);
        if (stage !== "counts" || local !== "first") return;
        local = "one";
        compare("received");
        if (name === "once") {
          const before = ledger.snapshot();
          custody = advanceCustody(custody, { kind: "fence" });
          compare("stop", before);
        } else if (name === "race") {
          // A competing caller completes both rows before our next guard.
          for (const statement of statements) rival.push(await operators.count(statement));
          assert.notDeepEqual(rival[0], candidates[0]);
          checkpoint = await proposeCount(pins, closed, rival);
          assert.deepEqual(await dispatch.save(stage, key, pack(rival)), pack(rival));
          compare("race");
        }
      },
      async save(stage, key, bytes) {
        if (stage === "guardians") {
          statements = (await finishSum(pins, closed, bytes)).statements;
          assert.equal(statements.length, 2);
        } else if (stage === "counts") {
          assert.deepEqual(bytes, pack(candidates));
          checkpoint = await proposeCount(pins, closed, candidates);
        } else {
          assert.equal(stage, "count-witness");
          assert.deepEqual(bytes, note);
        }
        const winner = await dispatch.save(stage, key, bytes);
        assert.deepEqual(winner, bytes);
        local = "";
        verified = true;
        compare("retain");
        return winner;
      },
      async validated(stage, key, bytes) {
        if (ledger.snapshot()[stage]?.acknowledged) return dispatch.validated(stage, key, bytes);
        if (!verified) {
          assert.equal(stage, "counts");
          assert.deepEqual(bytes, pack(rival));
          verified = true;
          compare("verify");
        }
        await dispatch.validated(stage, key, bytes);
        if (stage === "count-witness") compare("ack");
        else {
          verified = false;
          compare("advance");
        }
      },
    };
    return prepareGuardedTally(
      pins,
      frozen,
      {
        ...operators,
        async count(bytes) {
          assert.deepEqual(bytes, item(statements, candidates.length));
          local = candidates.length ? "second" : "first";
          compare("call");
          const row = await operators.count(bytes);
          candidates.push(row);
          return row;
        },
        async witness(bytes) {
          assert.deepEqual(bytes, checkpoint);
          local = rival.length ? "WB" : "WA";
          compare("call");
          note = Buffer.from(await operators.witness(bytes));
          return note;
        },
      },
      journal,
      (request) => {
        local = "guardian";
        compare("call");
        return guardians(request);
      },
    );
  }
  try {
    closed = await prepareClosed(
      pins,
      frozen,
      "external",
      operators,
      guardedVotingJournal(store, authority, ledger),
    );
    compare("init");
    if (name === "race" || name === "once") {
      await assert.rejects(execute(), mismatch);
      assert.equal(candidates.length, 1);
      if (name === "race") {
        ledger.close();
        ledger = openSqliteCloseCustody(path, pins, authority);
        local = "";
        compare("restart");
      } else {
        assert.throws(() => ledger.snapshot(), mismatch);
        assert.equal(item(steps, index++)["local"], "second");
      }
    }
    if (name === "early") {
      await assert.rejects(execute(), mismatch);
      assert(dropped && !ledger.snapshot()["count-witness"]?.acknowledged);
      assert.equal(item(steps, index++)["event"], "release");
    } else if (name !== "once") {
      const result = await execute();
      assert.deepEqual(result.closed, closed);
      assert(note);
      const rows = rival.length ? rival : candidates;
      assert.deepEqual(result.tally, await checkCount(pins, closed, note, rows));
      compare("release");
    }
    assert.equal(index, steps.length);
  } finally {
    ledger.close();
  }
}
try {
  for (const name of ["release", "race", "once", "early"] as const) await replay(name);
  console.log("Compared", compared, "guarded tally states and refused two unsafe transitions.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
