// Replay the manual policy with the SQLite authority and custody guards.
// H stays fixed. Primary and retained markers are symbolic. A signer request
// means both retry and phase checks passed. No close is actually signed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkFreezeRetry, guardFreeze } from "../../remote/format2/reservation-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-guarded-freeze-"));
const pins = { definition: "11".repeat(32), election: "22".repeat(32) };
const writer = "old";
const head = { size: 11, root: "33".repeat(32) };
const rival = { size: 12, root: "44".repeat(32) };
const mismatch = { message: "custody-mismatch" };
let compared = 0;
let controls = 0;

function replay(name: string, actions: string[], weak = false) {
  const rows = trace(dir, "guarded-freeze", "guardedFreeze", name + "Test");
  assert.equal(rows.length, actions.length, name);
  const path = join(dir, name);
  let db = openSqliteCustody(path, pins, { writer, head });
  const id = db.id;
  let locked = false;
  let primary = false;
  let retained = false;
  let slot = "";

  function apply(action: string) {
    const prior = db.snapshot();
    switch (action) {
      case "start":
        return;
      case "restart":
        locked = false;
        db.close();
        db = openSqliteCustody(path, pins);
        assert.equal(db.id, id);
        return;
      case "restore":
        primary = false;
        slot = "";
        return;
      case "fence":
        db.change(prior, { kind: "fence" });
        return;
      case "reserve":
      case "reserveB": {
        const packet = action === "reserve" ? "A" : "B";
        const reservation = {
          position: head.size,
          payload: Buffer.from(packet),
          credential: Buffer.alloc(0),
        };
        db.change(prior, { kind: "reserve", reservation });
        slot = packet;
        return;
      }
      case "intent":
      case "wrongHead": {
        const target = action === "intent" ? head : rival;
        checkFreezeRetry(prior, pins, writer, target, primary, retained);
        if (prior.freeze === "open") db.change(prior, { kind: "begin-freeze", head: target });
        guardFreeze(db.snapshot(), pins, writer, target, "intent");
        locked = true;
        return;
      }
      case "commit":
        assert(locked);
        guardFreeze(prior, pins, writer, head, "intent");
        primary = true;
        locked = false;
        return;
      case "retain":
        assert(primary);
        checkFreezeRetry(prior, pins, writer, head, primary, retained);
        guardFreeze(prior, pins, writer, head, "intent");
        retained = true;
        return;
      case "ack":
        checkFreezeRetry(prior, pins, writer, head, primary, retained);
        // Only the controller can attest these facts to the authority.
        assert(primary && retained);
        if (prior.freeze === "intent") db.change(prior, { kind: "acknowledge-freeze", head });
        guardFreeze(db.snapshot(), pins, writer, head, "frozen");
        return;
      case "recover":
      case "sign":
        checkFreezeRetry(prior, pins, writer, head, primary, retained);
        guardFreeze(prior, pins, writer, head, "frozen");
        return;
      default:
        throw Error(action);
    }
  }

  try {
    for (const [i, action] of actions.entries()) {
      const row = item(rows, i);
      const unsafe = weak && i === actions.length - 1;
      const before = db.snapshot();
      const event = action === "reserveB" ? "reserve" : action;
      if (unsafe || row["event"] === "refused") {
        assert.throws(() => apply(action), mismatch);
        assert.deepEqual(db.snapshot(), before);
        if (unsafe) {
          assert.equal(row["event"], event);
          controls++;
          continue;
        }
      } else {
        apply(action);
        assert.equal(row["event"], event);
      }
      const saved = db.snapshot();
      assert.deepEqual(saved.head, head);
      assert.equal(saved.writer, writer);
      assert.equal(
        saved.serial,
        Number(!!row["intent"]) +
          Number(row["ack"]) +
          Number(row["fenced"]) +
          Number(!!row["pending"]),
      );
      const observed: Record<string, unknown> = {
        head: "H",
        kept: "H",
        slot,
        locked,
        primary,
        retained,
        pending: saved.pending?.payload.toString() ?? "",
        intent: saved.freeze === "open" ? "" : "H",
        ack: saved.freeze === "frozen",
        fenced: saved.fenced,
      };
      for (const [key, value] of Object.entries(observed))
        assert.deepEqual(value, row[key], name + " " + String(i) + " " + key);

      // A lost marker after acknowledgement must not be treated like an
      // interrupted retention under an unacknowledged intent.
      if (saved.freeze === "frozen" && !saved.fenced && primary)
        assert.throws(() => checkFreezeRetry(saved, pins, writer, head, true, false), mismatch);
      compared++;
    }
  } finally {
    db.close();
  }
}

const marked = ["start", "intent", "commit", "retain"];
const acknowledged = [...marked, "ack"];
try {
  replay("intentRetry", [
    "start",
    "intent",
    "restart",
    "reserve",
    "wrongHead",
    "intent",
    "commit",
    "restart",
    "retain",
    "restart",
    "sign",
    "ack",
    "restart",
    "ack",
    "sign",
  ]);
  replay("frozenRecovery", [
    ...marked,
    "restart",
    "recover",
    "ack",
    "restart",
    "recover",
    "reserve",
    "restore",
    "recover",
  ]);
  replay("lostSlot", ["start", "reserve", "restore", "intent"]);
  replay("markerRollback", [...marked, "restore", "intent", "ack"]);
  replay("acknowledgedRollback", [...acknowledged, "restore", "sign"]);
  replay("fence", [...acknowledged, "fence", "sign"]);
  replay("ignoreIntent", ["start", "intent", "restart", "reserveB"], true);
  replay("early", [...marked, "sign"], true);
  replay("unfenced", [...acknowledged, "fence", "sign"], true);
  console.log(
    "Compared",
    compared,
    "guarded freeze states and refused",
    controls,
    "unsafe transitions.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
