// Replay the two close stages against the SQLite reservation authority and
// close ledger. The primary, signer replies and verifier verdicts are symbolic.
// Only X and Y stand for valid voting rows. No key or real vote is used.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkClosePrimary,
  emptyClosePrimary,
  guardCloseCandidate,
  guardCloseSigning,
  type ClosePrimary,
} from "../../remote/format2/close-custody.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-guarded-close-"));
const pins = { definition: "11".repeat(32), election: "22".repeat(32) };
const head = { size: 11, root: "33".repeat(32) };
const offline = { message: "custody-closed" };
const mismatch = { message: "custody-mismatch" };
const label = (value: Buffer | null | undefined) =>
  value?.equals(Buffer.of(1)) ? "1" : (value?.toString() ?? "");
let compared = 0;
let controls = 0;

function replay(name: string, actions: string[], weak = false) {
  const rows = trace(dir, "guarded-close", "guardedClose", name + "Test");
  assert.equal(rows.length, actions.length, name);
  const path = join(dir, name);
  const reservation = path + ".reservation";
  const backup = reservation + ".open";
  let journal = openSqliteCustody(reservation, pins, { writer: "writer", head });
  const reservationId = journal.id;
  if (name === "outage") {
    journal.close();
    copyFileSync(reservation, backup);
    journal = openSqliteCustody(reservation, pins);
  }
  const opening = journal.snapshot();
  const intent = journal.change(opening, { kind: "begin-freeze", head });
  const frozen = journal.change(intent, { kind: "acknowledge-freeze", head });
  const authority = {
    get id() {
      return journal.id;
    },
    snapshot: () => journal.snapshot(),
  };
  let db = openSqliteCloseCustody(path, pins, authority, true);
  const id = db.id;
  let state = db.snapshot();
  const primary: ClosePrimary = emptyClosePrimary();
  let waiting = "";
  let canvass = "";
  let stopped: Buffer | undefined;

  function status() {
    try {
      const snapshot = journal.snapshot();
      if (snapshot.fenced) return "fenced";
      return snapshot.freeze === "frozen" ? "active" : "lost-freeze";
    } catch (error) {
      assert(error instanceof Error && error.message === offline.message);
      return "offline";
    }
  }

  function reopenLedger() {
    db.close();
    db = openSqliteCloseCustody(path, pins, authority);
    assert.equal(db.id, id);
    assert.deepEqual(db.snapshot(), state);
  }

  function apply(action: string, arg: string) {
    const stage = state.freeze?.acknowledged ? "voting" : "freeze";
    const row = primary[stage];
    const request = Buffer.from(arg);
    switch (action) {
      case "init":
        return;
      case "restart":
        waiting = "";
        reopenLedger();
        return;
      case "rollback":
        primary[stage] = null;
        return;
      case "lost-sentinel":
        primary.freeze = primary.voting = null;
        return;
      case "conflict":
        assert(row);
        primary[stage] = { ...row, response: Buffer.from("Y") };
        return;
      case "status":
        if (arg === "active") {
          journal = openSqliteCustody(reservation, pins);
          assert.equal(journal.id, reservationId);
          assert.deepEqual(journal.snapshot(), frozen);
          reopenLedger();
          stopped = undefined;
          return;
        }
        stopped = readFileSync(path);
        if (arg === "fenced") journal.change(journal.snapshot(), { kind: "fence" });
        else {
          journal.close();
          if (arg === "lost-freeze") {
            // Same authority, pins, writer and head, but before the freeze.
            copyFileSync(backup, reservation);
            journal = openSqliteCustody(reservation, pins);
            assert.equal(journal.id, reservationId);
            assert.deepEqual(journal.snapshot(), opening);
          } else assert.equal(arg, "offline");
        }
        return;
      case "intent":
        db.change(state, { kind: "begin", stage: arg === "freeze" ? "freeze" : "voting", request });
        return;
      case "sign":
        checkClosePrimary(db.snapshot(), authority.snapshot(), primary);
        guardCloseSigning(state, authority.snapshot(), request);
        waiting = arg;
        return;
      case "winner": {
        const sent = waiting;
        waiting = "";
        if (stage === "voting") {
          guardCloseCandidate(state, authority.snapshot(), Buffer.from(sent));
          if (arg === "bad") throw Error("invalid-response");
        }
        const response = arg === "1" ? Buffer.of(1) : Buffer.from(arg);
        db.change(state, { kind: "retain", stage, request: Buffer.from(stage), response });
        return;
      }
      case "install": {
        checkClosePrimary(db.snapshot(), authority.snapshot(), primary);
        const saved = state[stage];
        assert(saved?.response);
        primary[stage] = {
          request: Buffer.from(saved.request),
          response: Buffer.from(saved.response),
        };
        return;
      }
      case "sentinel":
      case "ack":
        checkClosePrimary(db.snapshot(), authority.snapshot(), primary);
        // The controller rereads the committed pair before acknowledging.
        if (!row) throw Error("missing-row");
        db.change(state, { kind: "acknowledge", stage, ...row });
        return;
      case "advance":
        checkClosePrimary(db.snapshot(), authority.snapshot(), primary);
        assert(state.voting?.acknowledged && primary.voting);
        canvass = "C" + label(primary.voting.response);
        return;
      default:
        throw Error(action);
    }
  }

  try {
    for (const [i, step] of actions.entries()) {
      const row = item(rows, i);
      const [action = "", arg = ""] = step.split(" ");
      const unsafe = weak && i === actions.length - 1;
      canvass = "";
      let event = action;
      if (unsafe || row["event"] === "refused") {
        const failure =
          arg === "bad"
            ? { message: "invalid-response" }
            : step === "ack missing"
              ? { message: "missing-row" }
              : status() === "offline"
                ? offline
                : mismatch;
        assert.throws(() => apply(action, arg), failure, name + " " + step);
        if (unsafe) {
          assert.deepEqual(db.snapshot(), state);
          assert.equal(row["event"], action);
          controls++;
          continue;
        }
        event = "refused";
      } else {
        apply(action, arg);
      }
      const observedStatus = status();
      if (observedStatus !== "active") {
        // The API cannot expose a snapshot without active custody. Check
        // the last observed state against an unchanged on-disk ledger.
        assert.throws(() => db.snapshot(), observedStatus === "offline" ? offline : mismatch);
        assert.deepEqual(readFileSync(path), stopped);
      } else if (event === "refused") assert.deepEqual(db.snapshot(), state);
      else state = db.snapshot();
      const sentinel = !!state.freeze?.acknowledged;
      const stage = sentinel ? "voting" : "freeze";
      const slot = state[stage];
      const observed = {
        stage: state.voting?.acknowledged ? "done" : stage,
        intent: label(slot?.request),
        winner: label(slot?.response),
        primary: label(primary[stage]?.response),
        sentinel: sentinel && !!primary.freeze,
        waiting,
        status: observedStatus,
        event,
        canvass,
      };
      assert.deepEqual(observed, row, name + " " + String(i) + " " + step);
      compared++;
    }
  } finally {
    db.close();
    journal.close();
  }
}

const opened = ["init", "intent freeze", "winner 1", "install", "sentinel"];
const requested = [...opened, "intent voting", "sign voting"];
const chosen = [...requested, "winner X"];
const completed = [...chosen, "install", "ack"];
try {
  replay("order", [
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
  replay("lostResponse", [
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
  replay("retainedRetry", [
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
  replay("rollback", [...completed, "rollback", "install", "sign voting", "advance"]);
  replay("conflict", [...chosen, "install", "conflict", "install", "ack"]);
  replay("sentinel", [...completed, "lost-sentinel", "advance"]);
  replay("fence", [...requested, "status fenced", "winner X"]);
  replay("outage", [
    ...chosen,
    "status offline",
    "install",
    "status active",
    "install",
    "ack",
    "status lost-freeze",
    "advance",
  ]);
  replay("noIntent", [...opened, "sign voting"], true);
  replay("rival", [...opened, "intent voting", "sign rival"], true);
  replay("headOnly", [...completed, "rollback", "advance"], true);
  replay("substituted", [...completed, "conflict", "advance"], true);
  console.log(
    "Compared",
    compared,
    "guarded close states and refused",
    controls,
    "unsafe transitions.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
