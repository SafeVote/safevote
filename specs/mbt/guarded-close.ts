// Replay the two close stages against the SQLite ledger. The frozen
// authority, primary, signer replies and verifier verdicts are symbolic.
// Only X and Y stand for valid voting rows. No key or real vote is used.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkClosePrimary,
  emptyClosePrimary,
  guardCloseCandidate,
  guardCloseSigning,
  type ClosePrimary,
} from "../../remote/format2/close-custody.ts";
import { advanceCustody, initialCustody } from "../../remote/format2/reservation-custody.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-guarded-close-"));
const pins = { definition: "11".repeat(32), election: "22".repeat(32) };
const head = { size: 11, root: "33".repeat(32) };
const open = initialCustody(pins, "writer", head);
const intent = advanceCustody(open, { kind: "begin-freeze", head });
const frozen = advanceCustody(intent, { kind: "acknowledge-freeze", head });
const mismatch = { message: "custody-mismatch" };
const label = (value: Buffer | null | undefined) =>
  value?.equals(Buffer.of(1)) ? "1" : (value?.toString() ?? "");
let compared = 0;
let controls = 0;

function replay(name: string, actions: string[], weak = false) {
  const rows = trace(dir, "guarded-close", "guardedClose", name + "Test");
  assert.equal(rows.length, actions.length, name);
  const path = join(dir, name);
  let custody = frozen;
  const authority = { id: "44".repeat(32), snapshot: () => custody };
  let db = openSqliteCloseCustody(path, pins, authority, true);
  const id = db.id;
  let state = db.snapshot();
  const primary: ClosePrimary = emptyClosePrimary();
  let waiting = "";
  let canvass = "";

  function apply(action: string, arg: string) {
    const stage = state.freeze?.acknowledged ? "voting" : "freeze";
    const row = primary[stage];
    const request = Buffer.from(arg);
    switch (action) {
      case "init":
        return;
      case "restart":
        waiting = "";
        db.close();
        db = openSqliteCloseCustody(path, pins, authority);
        assert.equal(db.id, id);
        assert.deepEqual(db.snapshot(), state);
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
        custody = advanceCustody(custody, { kind: "fence" });
        return;
      case "intent":
        db.change(state, { kind: "begin", stage: arg === "freeze" ? "freeze" : "voting", request });
        return;
      case "sign":
        checkClosePrimary(state, custody, primary);
        guardCloseSigning(state, custody, request);
        waiting = arg;
        return;
      case "winner": {
        const sent = waiting;
        waiting = "";
        if (stage === "voting") {
          guardCloseCandidate(state, custody, Buffer.from(sent));
          if (arg === "bad") throw Error("invalid-response");
        }
        const response = arg === "1" ? Buffer.of(1) : Buffer.from(arg);
        db.change(state, { kind: "retain", stage, request: Buffer.from(stage), response });
        return;
      }
      case "install": {
        checkClosePrimary(state, custody, primary);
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
        checkClosePrimary(state, custody, primary);
        // The controller rereads the committed pair before acknowledging.
        if (!row) throw Error("missing-row");
        db.change(state, { kind: "acknowledge", stage, ...row });
        return;
      case "advance":
        checkClosePrimary(state, custody, primary);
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
              : mismatch;
        assert.throws(() => apply(action, arg), failure, name + " " + step);
        if (custody.fenced) assert.throws(() => db.snapshot(), mismatch);
        else assert.deepEqual(db.snapshot(), state);
        if (unsafe) {
          assert.equal(row["event"], action);
          controls++;
          continue;
        }
        event = "refused";
      } else {
        apply(action, arg);
        if (custody.fenced) assert.throws(() => db.snapshot(), mismatch);
        else state = db.snapshot();
      }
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
        status: custody.fenced ? "fenced" : "active",
        event,
        canvass,
      };
      assert.deepEqual(observed, row, name + " " + String(i) + " " + step);
      compared++;
    }
  } finally {
    db.close();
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
  replay("fence", [...requested, "status", "winner X"]);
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
