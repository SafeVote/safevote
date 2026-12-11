// Real random test signatures, Lean checks and SQLite close ledger. The
// primary, already-frozen reservation and competing caller are simulated.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkClose,
  prepareCanvassClose,
  prepareVotingClose,
  proposeClose,
  type SignedRow,
} from "../../remote/format2/close.ts";
import { emptyClosePrimary } from "../../remote/format2/close-custody.ts";
import {
  guardedVotingJournal,
  type ClosePrimaryStore,
} from "../../remote/format2/close-dispatch.ts";
import { closeContext, prepareClosed, type VotingJournal } from "../../remote/format2/finalize.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { advanceCustody, initialCustody } from "../../remote/format2/reservation-custody.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { item } from "../../tests/helpers.ts";
import { setupTestElection } from "../../tests/setup-election.ts";
import { trace } from "./trace.ts";

const { pins, history, operators } = await setupTestElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const intent = advanceCustody(initialCustody(pins, "writer", head), { kind: "begin-freeze", head });
const custody = advanceCustody(intent, { kind: "acknowledge-freeze", head });
const authority = { id: "22".repeat(32), snapshot: () => custody };
const context = closeContext(pins, head, "rehearsal");
const pack = (row: SignedRow) => Buffer.concat([frame(row.entry), frame(row.body)]);

// Compute the expected chain independently of prepareClosed. A losing
// voting or canvass row must give a different downstream request.
const statement = await prepareVotingClose(pins, history);
const x = await operators.voting(statement);
const y = await operators.voting(statement);
const cx = await prepareCanvassClose(pins, history, x);
assert.notDeepEqual(cx, await prepareCanvassClose(pins, history, y));
const a = await operators.canvass(cx);
const b = await operators.canvass(cx);
const wxb = await proposeClose(pins, history, x, b);
assert.notDeepEqual(wxb, await proposeClose(pins, history, x, a));
const noteA = Buffer.from(await operators.witness(wxb));
const noteB = Buffer.from(await operators.witness(wxb));
const expected = await checkClose(pins, history, x, b, noteB);
assert.notDeepEqual(expected, await checkClose(pins, history, x, b, noteA));
const requests = { canvass: cx, "close-witness": wxb };
const candidates = { canvass: pack(a), "close-witness": noteA };
const rivals = { canvass: pack(b), "close-witness": noteB };

const dir = mkdtempSync(join(tmpdir(), "sv-canvass-"));
const mismatch = { message: "custody-mismatch" };
let compared = 0;
async function replay(name: "release" | "early" | "lostCanvass") {
  const traceRows = trace(dir, "guarded-canvass", "guardedCanvass", name + "Test");
  const path = join(dir, name);
  let ledger = openSqliteCloseCustody(path, pins, authority, true);
  let primary = emptyClosePrimary();
  let index = 0;
  let local = "";
  let dropped = false;
  function compare(event: string, sent = "") {
    const state = ledger.snapshot();
    const witness = state.canvass?.acknowledged;
    const stage = witness ? "close-witness" : "canvass";
    const slot = state[stage];
    if (state.voting?.acknowledged) assert.deepEqual(state.voting.response, pack(x));
    if (witness) assert.deepEqual(state.canvass?.response, pack(b));
    if (slot)
      assert.deepEqual(
        slot.request,
        Buffer.concat([context, frame(Buffer.from(stage)), frame(requests[stage])]),
      );
    function label(bytes?: Buffer | null) {
      if (!bytes) return "";
      if (bytes.equals(candidates[stage])) return "A";
      assert.deepEqual(bytes, rivals[stage]);
      return "B";
    }
    assert.deepEqual(
      {
        vote: state.voting?.acknowledged ? "X" : "",
        canvass: witness ? "B" : "",
        missing: witness && !primary.canvass ? "canvass" : "",
        intent: slot ? (witness ? "WXB" : "CX") : "",
        winner: label(slot?.response),
        primary: label(primary[stage]?.response),
        ack: slot?.acknowledged ?? false,
        local,
        sent,
        event,
      },
      item(traceRows, index),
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
        next.canvass !== primary.canvass || next["close-witness"] !== primary["close-witness"];
      primary = next;
      if (installed) compare("install");
      return result;
    },
  };
  function execute() {
    const dispatch = guardedVotingJournal(store, authority, {
      ...ledger,
      change(prior, action) {
        if (name === "early" && action.stage === "close-witness" && action.kind === "acknowledge") {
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
        if (!row && (stage === "canvass" || stage === "close-witness")) compare("intent");
        return row;
      },
      async save(stage, key, bytes) {
        // Arrange a competing retain just before the local save.
        if (stage === "voting") await dispatch.save(stage, key, pack(x));
        if (stage === "freeze" || stage === "voting") return dispatch.save(stage, key, bytes);
        assert(stage === "canvass" || stage === "close-witness");
        assert.deepEqual(bytes, candidates[stage]);
        const race = stage === "canvass" || name === "release";
        if (race) await dispatch.save(stage, key, rivals[stage]);
        const winner = await dispatch.save(stage, key, bytes);
        assert.deepEqual(winner, race ? rivals[stage] : bytes);
        local = "A";
        compare("retain");
        if (stage === "close-witness" && race) throw Error("lost-reply");
        return winner;
      },
      async validated(stage, key, bytes) {
        if (ledger.snapshot()[stage]?.acknowledged || stage === "freeze")
          return dispatch.validated(stage, key, bytes);
        assert(stage === "voting" || stage === "canvass" || stage === "close-witness");
        if (stage !== "voting" && !bytes.equals(candidates[stage])) {
          assert.deepEqual(bytes, rivals[stage]);
          local = "B";
          compare("verify");
        }
        await dispatch.validated(stage, key, bytes);
        if (stage === "canvass") local = "";
        compare(stage === "voting" ? "voted" : stage === "canvass" ? "canvass" : "ack");
        if (stage === "close-witness" && name === "lostCanvass") throw Error("lost-ack-reply");
      },
    };
    return prepareClosed(
      pins,
      frozen,
      "rehearsal",
      {
        voting(bytes) {
          assert.deepEqual(bytes, statement);
          return y;
        },
        canvass(bytes) {
          assert.deepEqual(bytes, cx);
          local = "waiting";
          compare("sign", "CX");
          return a;
        },
        witness(bytes) {
          assert.deepEqual(bytes, wxb);
          local = "waiting";
          compare("sign", "WXB");
          return noteA;
        },
      },
      journal,
    );
  }

  try {
    compare("init");
    if (name === "release") {
      await assert.rejects(execute(), /lost-reply/);
      ledger.close();
      ledger = openSqliteCloseCustody(path, pins, authority);
      local = "";
      compare("restart");
      assert.deepEqual(await execute(), expected);
      compare("release");
    } else if (name === "early") {
      await assert.rejects(execute(), mismatch);
      assert(dropped && !ledger.snapshot()["close-witness"]?.acknowledged);
      assert.equal(item(traceRows, index++)["event"], "release");
    } else {
      await assert.rejects(execute(), /lost-ack-reply/);
      primary.canvass = null;
      compare("lost");
      await assert.rejects(execute(), mismatch);
      compare("refused");
    }
    assert.equal(index, traceRows.length);
  } finally {
    ledger.close();
  }
}
try {
  await replay("release");
  await replay("lostCanvass");
  await replay("early");
  console.log("Compared", compared, "guarded canvass states and refused early release.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
