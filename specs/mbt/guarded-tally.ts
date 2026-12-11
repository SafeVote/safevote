// Compare the three stages after an acknowledged close. Lean verifies a
// fresh two-contest fixture. Only the primary and reservation are symbolic.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkCount,
  checkCountPrefix,
  proposeCount,
  type SignedRow,
} from "../../remote/format2/close.ts";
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

async function replay(name: "race" | "once" | "early" | "release" | "interrupted") {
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
  const saved: SignedRow[] = [];
  let choice = "";
  let seen = "";
  const prefix = () => (saved.length === 2 ? choice + "2" : choice);
  const pairs = () => saved.map((row) => pack([row]));
  let checkpoint: Buffer;
  let closed: Buffer;
  let note: Buffer | undefined;

  function compare(event: string, state = ledger.snapshot()) {
    const batch = choice;
    const compacted = !!state.counts?.response;
    assert.deepEqual(state.countPrefix, compacted ? [] : pairs());
    if (compacted) assert.deepEqual(state.counts?.response, pack(saved));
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
        choice,
        seen,
        prefix: compacted ? "" : prefix(),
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
  function resumed() {
    if (saved.length && !seen) {
      seen = prefix();
      compare("verify");
    }
  }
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
        if (!row && !(stage === "counts" && saved.length)) compare("intent");
        return row;
      },
      async beforeSigning(key, stage, prior) {
        if (stage === "counts") {
          assert.deepEqual(prior, pairs());
          resumed();
        }
        await dispatch.beforeSigning(key, stage, prior);
      },
      async afterSigning(key, stage, prior) {
        if (stage === "counts") assert.deepEqual(prior, pairs());
        await dispatch.afterSigning(key, stage, prior);
      },
      async appendCount(key, prior, pair) {
        assert(typeof dispatch.appendCount === "function");
        assert.deepEqual(prior, pairs());
        const candidate = item(candidates, saved.length);
        assert.deepEqual(pair, pack([candidate]));
        if (name === "race" && !saved.length) {
          // Commit B at the same ordinal after A passed verification but
          // before A can append. Both signatures cover the same statement.
          const statement = item(statements, 0);
          const rival = await operators.count(statement);
          assert.notDeepEqual(rival, candidate);
          assert.deepEqual(await checkCountPrefix(pins, closed, [rival]), frame(statement));
          await dispatch.appendCount(key, prior, pack([rival]));
          saved.push(rival);
          choice = "B";
          compare("race");
        }
        await dispatch.appendCount(key, prior, pair);
        saved.push(candidate);
        choice ||= "A";
        seen = prefix();
        local = "";
        compare("append");
        if (name === "interrupted") throw Error("lost-append");
        if (name === "once") {
          const before = ledger.snapshot();
          custody = advanceCustody(custody, { kind: "fence" });
          compare("stop", before);
        }
      },
      async save(stage, key, bytes) {
        if (stage === "guardians") {
          statements = (await finishSum(pins, closed, bytes)).statements;
          assert.equal(statements.length, 2);
        } else if (stage === "counts") {
          resumed();
          assert.equal(saved.length, 2);
          assert.deepEqual(bytes, pack(saved));
          checkpoint = await proposeCount(pins, closed, saved);
          seen = "";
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
        assert(verified);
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
          local = "W" + choice;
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
    function restart() {
      ledger.close();
      ledger = openSqliteCloseCustody(path, pins, authority);
      local = seen = "";
      compare("restart");
    }
    if (name === "interrupted") {
      for (const n of [1, 2]) {
        await assert.rejects(execute(), /lost-append/);
        assert.equal(candidates.length, n);
        restart();
      }
    }
    if (name === "race" || name === "once") {
      await assert.rejects(execute(), mismatch);
      assert.equal(candidates.length, 1);
      if (name === "race") {
        local = "";
        compare("refused");
        restart();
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
      assert.equal(candidates.length, 2);
      assert.deepEqual(result.tally, await checkCount(pins, closed, note, saved));
      compare("release");
    }
    assert.equal(index, steps.length);
  } finally {
    ledger.close();
  }
}
try {
  for (const name of ["interrupted", "race", "once", "early", "release"] as const)
    await replay(name);
  console.log("Compared", compared, "guarded tally states and refused two unsafe transitions.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
