// Each trace starts with an independently bound, frozen SQLite recorder.
// Observe individual durable phases by interrupting the normal recorder API.
// Fault injection and readback use a separate connection to the primary WAL.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { statement as sql } from "../../remote/sqlite.ts";
import {
  prepareCanvassClose,
  prepareVotingClose,
  type SignedRow,
} from "../../remote/format2/close.ts";
import {
  checkClosePrimary,
  emptyClosePrimary,
  guardCloseSigning,
  type CloseAction,
} from "../../remote/format2/close-custody.ts";
import { closeContext } from "../../remote/format2/finalize.ts";
import type { Operators } from "../../remote/format2/operator.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { frame, operatorBytes, setupReport, verifyHead } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { item } from "../../tests/helpers.ts";
import { setupTestElection } from "../../tests/setup-election.ts";
import { trace } from "./trace.ts";

const { pins, history, operators } = await setupTestElection();
const head = await verifyHead(pins, history);
const statement = await prepareVotingClose(pins, history);
const context = closeContext(pins, head, "rehearsal");
const request = (stage: string) =>
  Buffer.concat([
    context,
    frame(Buffer.from(stage)),
    frame(stage === "freeze" ? history : statement),
  ]);
const pack = (row: SignedRow) => Buffer.concat([frame(row.entry), frame(row.body)]);
// Valid framing and attachment, with a wrong signature for this very statement.
const damaged = await setupReport(
  pins,
  "attach-record",
  Buffer.concat([frame(statement), frame(Buffer.alloc(19629))]),
);
const bad = {
  entry: operatorBytes(damaged["entry"], 65535),
  body: operatorBytes(damaged["body"], 1048576),
};
const sentinel = Buffer.of(1);
const writer = "writer";
const mode = "rehearsal";
const dir = mkdtempSync(join(tmpdir(), "sv-guarded-close-"));
const offline = { message: "custody-closed" };
const mismatch = { message: "custody-mismatch" };
const interrupt = new Error("test interruption");
const noSign = (): never => {
  throw Error("unexpected signer");
};
let compared = 0;
let controls = 0;

async function interrupted(work: Promise<unknown>) {
  try {
    await work;
  } catch (error) {
    if (error === interrupt) return;
    throw error;
  }
  assert.fail("missing interruption");
}
async function provision(path: string) {
  const authority = openSqliteCustody(path + ".authority", pins, { writer, head });
  authority.close();
  copyFileSync(path + ".authority", path + ".open");
  const active = openSqliteCustody(path + ".authority", pins);
  const prefix = await openPrefix(path + ".prefix", pins, history);
  const raw = await openRecordingStore(path, pins, history, () => 200, {
    writer,
    authority: active,
  });
  const store = withRetention(raw, pins, prefix);
  try {
    assert.deepEqual(await store.freeze(head), { ...head, history });
    const ledger = openSqliteCloseCustody(path + ".ledger", pins, active, true);
    try {
      assert(store.bindClose);
      await store.bindClose(head, ledger);
    } finally {
      ledger.close();
    }
  } finally {
    store.close();
    prefix.close();
    active.close();
  }
}
async function connect(path: string) {
  let authority = openSqliteCustody(path + ".authority", pins);
  const prefix = await openPrefix(path + ".prefix", pins);
  const source = { id: authority.id, snapshot: () => authority.snapshot() };
  const ledger = openSqliteCloseCustody(path + ".ledger", pins, source);
  const raw = await openRecordingStore(path, pins, undefined, noSign, {
    writer,
    authority: { ...authority, snapshot: source.snapshot },
  });
  const store = withRetention(raw, pins, prefix);
  assert(store.prepareCanvass);
  const prepare = store.prepareCanvass;
  const db = new DatabaseSync(path);
  assert.equal(db.prepare("PRAGMA journal_mode").get()?.["journal_mode"], "wal");
  function rows() {
    const primary = emptyClosePrimary();
    const found = sql<{ stage: string; request: Uint8Array; response: Uint8Array }>(
      db,
      "SELECT stage,request,response FROM journal ORDER BY rowid",
    ).all();
    for (const row of found) {
      assert(row.stage === "freeze" || row.stage === "voting");
      primary[row.stage] = {
        request: Buffer.from(row.request),
        response: Buffer.from(row.response),
      };
    }
    return primary;
  }
  function run(
    voting: Operators["voting"] = noSign,
    cut?: (action: CloseAction, after: boolean) => void,
  ) {
    return prepare(
      head,
      {
        ...ledger,
        change(prior, action) {
          cut?.(action, false);
          const next = ledger.change(prior, action);
          cut?.(action, true);
          return next;
        },
      },
      mode,
      voting,
    );
  }
  return {
    get authority() {
      return authority;
    },
    ledger,
    db,
    rows,
    run,
    restoreOpen() {
      const id = authority.id;
      copyFileSync(path + ".open", path + ".authority");
      authority = openSqliteCustody(path + ".authority", pins);
      assert.equal(authority.id, id);
      assert.equal(authority.snapshot().freeze, "open");
    },
    close() {
      db.close();
      store.close();
      ledger.close();
      prefix.close();
      authority.close();
    },
  };
}

// Suspend the actual callback between dispatch and delivery. Closing the
// recorder or fencing its writer must never replace the signed bytes.
async function holdVote(
  store: Awaited<ReturnType<typeof connect>>,
  cut?: (a: CloseAction, after: boolean) => void,
) {
  const ready = Promise.withResolvers<SignedRow>();
  const delivery = Promise.withResolvers<SignedRow | undefined>();
  let calls = 0;
  const result = store.run(async (bytes) => {
    assert.equal(++calls, 1);
    assert.deepEqual(bytes, statement);
    ready.resolve(await operators.voting(bytes));
    const row = await delivery.promise;
    if (!row) throw interrupt;
    return row;
  }, cut);
  const signed = await Promise.race([
    ready.promise,
    result.then(() => assert.fail("signer skipped")),
  ]);
  return {
    signed,
    deliver(row: SignedRow | undefined) {
      delivery.resolve(row);
      return result;
    },
  };
}

async function replay(name: string, actions: string[], weak = false) {
  const rows = trace(dir, "guarded-close", "guardedClose", name + "Test");
  assert.equal(rows.length, actions.length, name);
  const path = join(dir, name);
  await provision(path);
  let live = await connect(path);
  const id = live.ledger.id;
  const frozen = live.authority.snapshot();
  let state = live.ledger.snapshot();
  const replies = new Map<string, Buffer>();
  const statements = new Map<string, Buffer>();
  let waiting = "";
  let issued: Awaited<ReturnType<typeof holdVote>> | undefined;
  let canvass = "";
  let stopped: Buffer | undefined;

  function status() {
    try {
      const snapshot = live.authority.snapshot();
      if (snapshot.fenced) return "fenced";
      return snapshot.freeze === "frozen" ? "active" : "lost-freeze";
    } catch (error) {
      assert(error instanceof Error && error.message === offline.message);
      return "offline";
    }
  }
  function label(value?: Buffer | null) {
    if (!value) return "";
    if (value.equals(sentinel)) return "1";
    for (const [key, bytes] of replies) if (bytes.equals(value)) return key;
    throw Error("unrecognized signed response");
  }
  async function reopen() {
    live.close();
    live = await connect(path);
    assert.equal(live.ledger.id, id);
    assert.deepEqual(live.ledger.snapshot(), state);
    assert.deepEqual(live.authority.snapshot(), frozen);
  }
  async function apply(action: string, arg: string) {
    const stage = state.freeze?.acknowledged ? "voting" : "freeze";
    const primary = live.rows();
    const row = primary[stage];
    switch (action) {
      case "init":
        return;
      case "restart":
        if (issued) await interrupted(issued.deliver(undefined));
        waiting = "";
        issued = undefined;
        await reopen();
        return;
      case "rollback":
        assert.equal(live.db.prepare("DELETE FROM journal WHERE stage=?").run(stage).changes, 1);
        return;
      case "lost-sentinel":
        assert.equal(live.db.prepare("DELETE FROM journal").run().changes, 2);
        return;
      case "conflict": {
        assert(row);
        const rival = await operators.voting(statement);
        const other = await prepareCanvassClose(pins, history, rival);
        assert.notDeepEqual(other, statements.get("X"));
        replies.set("Y", pack(rival));
        assert.equal(
          live.db.prepare("UPDATE journal SET response=? WHERE stage='voting'").run(pack(rival))
            .changes,
          1,
        );
        return;
      }
      case "status":
        if (arg === "active") {
          await reopen();
          stopped = undefined;
          return;
        }
        stopped = readFileSync(path + ".ledger");
        if (arg === "fenced") live.authority.change(live.authority.snapshot(), { kind: "fence" });
        else {
          live.authority.close();
          if (arg === "lost-freeze") {
            live.restoreOpen();
          } else assert.equal(arg, "offline");
        }
        return;
      case "intent":
        live.ledger.change(state, {
          kind: "begin",
          stage: arg === "freeze" ? "freeze" : "voting",
          request: request(arg),
        });
        return;
      case "sign":
        checkClosePrimary(live.ledger.snapshot(), live.authority.snapshot(), primary);
        guardCloseSigning(state, live.authority.snapshot(), request(arg));
        issued = await holdVote(live, (op, after) => {
          if (op.stage === "voting" && op.kind === "retain" && after) throw interrupt;
        });
        waiting = arg;
        return;
      case "winner": {
        waiting = "";
        if (stage === "freeze") {
          await interrupted(
            live.run(noSign, (op, after) => {
              if (op.stage === "freeze" && op.kind === "retain" && after) throw interrupt;
            }),
          );
        } else {
          assert(issued);
          const response = arg === "bad" ? bad : issued.signed;
          const result = issued.deliver(response);
          issued = undefined;
          await interrupted(result);
          replies.set(arg, pack(response));
          statements.set(arg, await prepareCanvassClose(pins, history, response));
        }
        return;
      }
      case "install":
        // The stop is inside the second transaction, after the primary COMMIT.
        await interrupted(
          live.run(noSign, (op, after) => {
            if (op.stage === stage && op.kind === "acknowledge" && !after) throw interrupt;
          }),
        );
        return;
      case "ack":
      case "sentinel":
        checkClosePrimary(live.ledger.snapshot(), live.authority.snapshot(), primary);
        if (!row) throw Error("missing-row");
        await interrupted(
          live.run(noSign, (op, after) => {
            if (op.stage === stage && op.kind === "acknowledge" && after) throw interrupt;
          }),
        );
        return;
      case "advance": {
        const answer = await live.run();
        const source = label(primary.voting?.response);
        assert.deepEqual(answer, statements.get(source));
        canvass = "C" + source;
        return;
      }
      default:
        throw Error(action);
    }
  }
  try {
    for (const [i, step] of actions.entries()) {
      const model = item(rows, i);
      const [action = "", arg = ""] = step.split(" ");
      const unsafe = weak && i === actions.length - 1;
      let event = action;
      canvass = "";
      if (unsafe || model["event"] === "refused") {
        const failure =
          arg === "bad"
            ? { message: "close.quorum" }
            : step === "ack missing"
              ? { message: "missing-row" }
              : status() === "offline"
                ? offline
                : mismatch;
        const before = live.rows();
        await assert.rejects(apply(action, arg), failure, name + " " + step);
        assert.deepEqual(live.rows(), before);
        if (unsafe) {
          assert.deepEqual(live.ledger.snapshot(), state);
          assert.equal(model["event"], action);
          controls++;
          continue;
        }
        event = "refused";
      } else await apply(action, arg);
      const observedStatus = status();
      if (observedStatus !== "active") {
        // Compare bytes even when the public API must withhold the snapshot.
        assert.throws(
          () => live.ledger.snapshot(),
          observedStatus === "offline" ? offline : mismatch,
        );
        assert.deepEqual(readFileSync(path + ".ledger"), stopped);
      } else if (event === "refused") assert.deepEqual(live.ledger.snapshot(), state);
      else state = live.ledger.snapshot();
      const marked = !!state.freeze?.acknowledged;
      const stage = marked ? "voting" : "freeze";
      const slot = state[stage];
      if (slot) assert.deepEqual(slot.request, request(stage));
      const primary = live.rows();
      if (primary[stage]) assert.deepEqual(primary[stage].request, request(stage));
      assert.deepEqual(
        {
          stage: state.voting?.acknowledged ? "done" : stage,
          intent: slot ? stage : "",
          winner: label(slot?.response),
          primary: label(primary[stage]?.response),
          sentinel: marked && !!primary.freeze,
          waiting,
          status: observedStatus,
          event,
          canvass,
        },
        model,
        name + " " + String(i) + " " + step,
      );
      compared++;
    }
  } finally {
    live.close();
  }
}
// The Quint model has one outstanding call. Compare both settled stages of a
// two-caller schedule to its retainedRetry trace. Hold only the test signers:
// the two recorders, transactions and independent ledger handles stay real.
async function race() {
  const path = join(dir, "race");
  const phases = trace(dir, "guarded-close", "guardedClose", "retainedRetryTest");
  await provision(path);
  const first = await connect(path);
  const second = await connect(path);
  const ledgerDb = new DatabaseSync(path + ".ledger");
  let winningRow: SignedRow | undefined;

  function observedWinner(bytes?: Buffer | null) {
    if (!bytes) return "";
    assert(winningRow);
    assert.deepEqual(bytes, pack(winningRow));
    return "X";
  }
  function compare(store: typeof first, event: string) {
    const model = phases.find((row) => row["stage"] !== "freeze" && row["event"] === event);
    assert(model);
    const state = store.ledger.snapshot();
    const primary = store.rows();
    assert(state.voting && primary.freeze);
    assert.deepEqual(state.voting.request, request("voting"));
    assert.deepEqual(primary.freeze, { request: request("freeze"), response: sentinel });
    if (primary.voting) assert.deepEqual(primary.voting.request, request("voting"));
    assert.deepEqual(
      [
        state.voting.acknowledged ? "done" : "voting",
        state.freeze?.acknowledged,
        observedWinner(state.voting.response),
        observedWinner(primary.voting?.response),
      ],
      [model["stage"], model["sentinel"], model["winner"], model["primary"]],
    );
  }
  try {
    // A failed ledger write must leave only the intent; it cannot install
    // even a fully valid response in the recorder.
    ledgerDb.exec(`CREATE TRIGGER refuse_retain AFTER UPDATE ON close_custody WHEN NEW.serial=5
      BEGIN SELECT RAISE(ABORT,'retain-interrupted'); END`);
    await assert.rejects(
      first.run(async (bytes) => {
        assert.deepEqual(bytes, statement);
        return operators.voting(bytes);
      }),
      /retain-interrupted/,
    );
    compare(first, "intent");
    ledgerDb.exec("DROP TRIGGER refuse_retain");
    // The recorder must see its own voting row, then lose it at COMMIT.
    first.db.exec(`CREATE TABLE fault_parent(id INTEGER PRIMARY KEY);
      CREATE TABLE fault_child(ref INTEGER REFERENCES fault_parent(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER refuse_install AFTER INSERT ON journal WHEN NEW.stage='voting'
      BEGIN INSERT INTO fault_child VALUES(1); END`);
    ledgerDb.exec(`CREATE TRIGGER refuse_ack AFTER UPDATE ON close_custody WHEN NEW.serial=6
      BEGIN SELECT RAISE(ABORT,'ack-interrupted'); END`);
    const delayed = await holdVote(first);
    const faster = await holdVote(second);
    winningRow = faster.signed;
    const expected = await prepareCanvassClose(pins, history, winningRow);
    assert.notDeepEqual(await prepareCanvassClose(pins, history, delayed.signed), expected);
    await assert.rejects(faster.deliver(winningRow), /FOREIGN KEY constraint failed/);
    compare(first, "winner");
    assert.equal(first.db.prepare("SELECT COUNT(*) AS n FROM fault_child").get()?.["n"], 0);
    first.db.exec("DROP TRIGGER refuse_install");
    await assert.rejects(delayed.deliver(delayed.signed), /ack-interrupted/);
    compare(second, "install");
    ledgerDb.exec("DROP TRIGGER refuse_ack");
  } finally {
    ledgerDb.close();
    second.close();
    first.close();
  }
  const restarted = await connect(path);
  try {
    compare(restarted, "install");
    assert(winningRow);
    assert.deepEqual(await restarted.run(), await prepareCanvassClose(pins, history, winningRow));
    compare(restarted, "ack");
  } finally {
    restarted.close();
  }
}

const opened = ["init", "intent freeze", "winner 1", "install", "sentinel"];
const requested = [...opened, "intent voting", "sign voting"];
const chosen = [...requested, "winner X"];
const completed = [...chosen, "install", "ack"];
try {
  await replay("order", [
    "init",
    "intent voting",
    "intent freeze",
    "sign freeze",
    "winner 1",
    "restart",
    "ack missing",
    "install",
    "sentinel",
    "sign voting",
    "intent voting",
    "sign rival",
  ]);
  await replay("lostResponse", [
    ...requested,
    "restart",
    "intent rival",
    "sign voting",
    "winner bad",
    "sign voting",
    "winner Y",
    "install",
    "ack",
    "advance",
  ]);
  await replay("retainedRetry", [
    ...chosen,
    "restart",
    "sign voting",
    "install",
    "rollback",
    "ack missing",
    "install",
    "ack",
    "restart",
    "advance",
  ]);
  await replay("rollback", [...completed, "rollback", "install", "sign voting", "advance"]);
  await replay("conflict", [...chosen, "install", "conflict", "install", "ack"]);
  await replay("sentinel", [...completed, "lost-sentinel", "advance"]);
  await replay("fence", [...requested, "status fenced", "winner X"]);
  await replay("outage", [
    ...chosen,
    "status offline",
    "install",
    "status active",
    "install",
    "ack",
    "status lost-freeze",
    "advance",
  ]);
  await replay("noIntent", [...opened, "sign voting"], true);
  await replay("rival", [...opened, "intent voting", "sign rival"], true);
  await replay("trustReply", [...requested, "winner bad"], true);
  await replay("headOnly", [...completed, "rollback", "advance"], true);
  await replay("substituted", [...completed, "conflict", "advance"], true);
  await race();
  console.log(
    "Compared",
    compared,
    "guarded close states and refused",
    controls,
    "unsafe transitions; two concurrent signed replies converged on the retained winner after three storage failures.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
