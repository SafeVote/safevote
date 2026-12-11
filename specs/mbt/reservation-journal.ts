// Replay the journal against a real SQLite authority. The primary and
// witness are symbolic. The integration tests exercise actual signed rows.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkCustody,
  guardRelease,
  guardSigning,
} from "../../remote/format2/reservation-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-journal-"));
const pins = { definition: "11".repeat(32), election: "22".repeat(32) };
const opening = { size: 11, root: "33".repeat(32) };
const child = { size: 12, root: "44".repeat(32) };
const intent = (name: string) => ({
  position: 11,
  payload: Buffer.from(name),
  credential: Buffer.alloc(0),
});
const start = ["init", "reserve", "install", "sign"];
const transfer = [...start, "fence", "promote"];
let steps = 0;
function replay(name: string, actions: string[], control = false) {
  const rows = trace(dir, "reservation-journal", "reservationJournal", name + "Test");
  if (!control) assert.equal(rows.length, actions.length);
  const path = join(dir, name);
  let db = openSqliteCustody(path, pins, { writer: "old", head: opening });
  let online = true,
    slot = "",
    signer = "",
    owner = "old",
    head = "",
    writing = false;
  let reply = "";
  function current() {
    if (!online) throw Error("unavailable");
    return db.snapshot();
  }
  function apply(action: string) {
    const at = head ? child : opening;
    const pending = slot ? intent(slot) : null;
    switch (action) {
      case "init":
        break;
      case "reserve":
      case "rival": {
        const before = current();
        checkCustody(before, pins, owner, at, pending);
        db.change(before, {
          kind: "reserve",
          reservation: intent(action === "reserve" ? "A" : "B"),
        });
        writing = true;
        break;
      }
      case "install":
        assert(writing);
        writing = false;
        slot = "A";
        break;
      case "restart":
        db.close();
        db = openSqliteCustody(path, pins);
        writing = false;
        signer = "";
        break;
      case "restore":
        slot = "";
        signer = "";
        break;
      case "offline":
        online = false;
        break;
      case "online":
        online = true;
        break;
      case "sign":
        checkCustody(current(), pins, owner, at, pending);
        assert(pending);
        guardSigning(current(), pins, owner, at, pending);
        signer = owner;
        break;
      case "finish": {
        const actor = signer;
        signer = "";
        guardSigning(current(), pins, actor, at, intent(slot));
        head = slot;
        slot = "";
        break;
      }
      case "acknowledge":
        db.change(current(), { kind: "acknowledge", reservation: intent(head), head: at });
        break;
      case "retry":
        guardRelease(current(), pins, owner, at);
        reply = head;
        break;
      case "fence":
        db.change(current(), { kind: "fence" });
        owner = "";
        break;
      case "promote":
        db.change(current(), { kind: "promote", writer: "new", head: at, pending });
        owner = "new";
        break;
      default:
        throw Error(action);
    }
  }
  try {
    for (const [i, action] of actions.entries()) {
      const row = item(rows, i);
      const last = control && i === actions.length - 1;
      const rejected = row["event"] === "refused";
      const before = db.snapshot();
      if (rejected || last) {
        assert.throws(() => apply(action), {
          message: online ? "custody-mismatch" : "unavailable",
        });
        assert.deepEqual(db.snapshot(), before);
      } else apply(action);
      steps++;
      const event = action === "rival" ? "reserve" : action;
      if (last) {
        assert.equal(row["event"], event);
        return;
      }
      const saved = db.snapshot();
      const observed: Record<string, unknown> = {
        event: rejected ? "refused" : event,
        owner: saved.fenced ? "" : saved.writer,
        serial: { "#bigint": String(saved.serial) },
        online,
        pending: saved.pending?.payload.toString() ?? "",
        kept: saved.head.root === child.root ? "A" : "",
        slot,
        head,
        writing,
        signer,
        reply,
      };
      for (const [k, v] of Object.entries(observed)) {
        assert.deepEqual(v, row[k], name + " " + String(i) + " " + k);
      }
    }
  } finally {
    db.close();
  }
}
try {
  replay("sameHead", [...start, "restore", "fence", "promote"]);
  replay("interrupted", ["init", "reserve", "restart", "rival", "sign"]);
  replay("outageRetry", [
    "init",
    "reserve",
    "install",
    "offline",
    "sign",
    "online",
    "sign",
    "finish",
    "offline",
    "acknowledge",
    "online",
    "acknowledge",
    "restart",
    "retry",
  ]);
  replay("fencedSigner", [...transfer, "finish", "sign", "finish", "acknowledge", "retry"]);
  replay("headOnly", [...start, "restore", "fence", "promote"], true);
  replay("unfenced", [...transfer, "finish"], true);
  replay("offline", ["init", "reserve", "install", "offline", "sign"], true);
  console.log(
    "Compared",
    steps,
    "reservation journal states and refused all three unsafe transitions.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
