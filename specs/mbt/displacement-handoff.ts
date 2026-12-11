// Start at the model's spent decision and exact pending replacement.
// The case digest and signer anchors stand for external evidence. No review,
// grant, signature or production promotion is issued by this test.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { checkReissue, verifyHead } from "../../remote/format2/recording.ts";
import { guardSigning, type CustodyState } from "../../remote/format2/reservation-custody.ts";
import { openSqliteCustody, type SQLiteCustody } from "../../remote/format2/sqlite-custody.ts";
import { stoppedSQLite } from "../../remote/format2/stopped-sqlite.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import { checkDisplacementFiles, type SpentCopy } from "../../scripts/check-displacement.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";
import { readNote } from "../../tests/reference/log.ts";
import { trace } from "./trace.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, prefixes, view } = amendedFixture(fields);
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const head = await verifyHead(pins, opening);
const [position, payload, credential] = item(view.replacements, 0);
const pending = { position, payload, credential };
const note = item(fields, 47);
const after = await checkReissue(pins, opening, payload, credential, note);
assert.equal(after.effect, "void-earlier");
assert.deepEqual(after.history, item(prefixes, 4));
const approvalDigest = hash("sha256", "test-only reviewed case");
const mismatch = { message: "custody-mismatch" };

function scenario(dir: string, name: string) {
  const test = "replacement" + name + "Test";
  const states = trace(dir, "displacement-approval", "displacementHandoff", test);
  // Read the second variable from the very same ITF run.
  const file = parse(readFileSync(join(dir, test + ".itf.json"), "utf8"));
  const evidence = itemsOf(fieldsOf(file)["states"]);
  assert.equal(states.length, evidence.length);
  return states.map((s, i) => ({ s, j: fieldsOf(fieldsOf(item(evidence, i))["j"]) })).slice(3);
}

function progress(state: CustodyState) {
  return state.winner ? "note" : state.signer ? "signer" : "bare";
}

// Reserve through the guarded recorder. On a successful handoff, stop
// immediately after the primary commit, before its independent acknowledgment.
async function record(primary: string, authority: SQLiteCustody, writer: "old" | "new") {
  const first = writer === "old";
  const store = await openRecordingStore(primary, pins, first ? opening : undefined, undefined, {
    writer,
    authority: {
      ...authority,
      change(prior, action) {
        if (action.kind === "acknowledge") throw Error("stop-after-commit");
        return authority.change(prior, action);
      },
    },
  });
  try {
    await assert.rejects(
      store.reissue(head, payload, credential, async (text) => {
        assert.deepEqual(text, readNote(note).text);
        if (first) throw Error("stop-at-reservation");
        return note;
      }),
      { message: first ? "stop-at-reservation" : "stop-after-commit" },
    );
  } finally {
    store.close();
  }
}

const moved = ["fence", "old", "replace", "restart"] as const;
const signer = ["signer", "fence", "restore", "replace"] as const;
const cases = [
  ["Restart", [...moved, "old", "new"]],
  ["Signer", signer, "LostSigner"],
  ["Note", ["signer", "note", "fence", "restore", "replace"], "LostNote"],
  ["Restore", [...moved, "restore", "new"], "MissingRecord"],
] as const;

async function replay(dir: string, [name, steps, weak]: (typeof cases)[number]) {
  const rows = scenario(dir, name);
  assert.equal(rows.length, steps.length + 1);
  if (weak) {
    const control = scenario(dir, weak);
    assert.deepEqual(control.slice(0, -1), rows.slice(0, -1));
    assert.equal(item(rows, -1).s["event"], "refused");
    assert.equal(item(control, -1).s["event"], weak === "MissingRecord" ? "commit" : "promote");
  }
  const primary = join(dir, name + ".sqlite");
  const reservation = primary + ".authority",
    prefix = primary + ".prefix";
  const files = { primary, reservation, prefix };
  (await openPrefix(prefix, pins, opening)).close();
  let authority = openSqliteCustody(reservation, pins, { writer: "old", head });
  const scope = { approvalDigest, reservationId: authority.id, pins, head, pending, writer: "old" };
  const spent: SpentCopy = { approvalDigest, used: true, successor: null };
  let copy = spent;
  let local = "bare";
  let observed = 0;
  function check(event: string) {
    const state = authority.snapshot();
    assert.equal(authority.id, scope.reservationId);
    assert.deepEqual(state.pending, pending);
    assert.equal(state.serial, 1 + Number(state.fenced) + 2 * state.retired.length);
    const { s, j } = item(rows, observed++);
    assert.equal(s["event"], event);
    assert.equal(copy.used, true);
    assert.equal(s["decision"], "used");
    assert.equal(s["reserved"], "A");
    assert.deepEqual(s["uses"], { "#bigint": "1" });
    assert.equal(s["writer"], state.fenced ? "" : state.writer);
    const db = new DatabaseSync(stoppedSQLite(primary).uri, { readOnly: true });
    try {
      const stored = db.prepare("SELECT position,payload,credential,note FROM slots").all();
      const committed = event === "commit";
      assert.equal(stored.length, 1);
      const row = item(stored, 0);
      assert.equal(row["position"], position);
      assert.deepEqual(row["payload"], Uint8Array.from(payload));
      assert.deepEqual(row["credential"], Uint8Array.from(credential));
      assert.deepEqual(row["note"], committed ? Uint8Array.from(note) : null);
      assert.equal(s["phase"], committed ? "live" : "");
      assert.equal(j["successor"], copy.successor !== null);
      assert.equal(j["copy"], local);
      if (committed) {
        assert.equal(s["committedBy"], state.writer);
        assert.deepEqual(state.winner?.note, note);
      } else {
        assert.equal(j["retained"], progress(state));
      }
    } finally {
      db.close();
    }
  }
  try {
    await record(primary, authority, "old");
    copyFileSync(primary, primary + ".backup");
    check("reserve");
    for (const action of steps) {
      const prior = authority.snapshot();
      if (action === "signer" || action === "note") {
        // The model has one signer stage. Intermediate revisions are
        // abstract anchors. The retained note itself was verified above.
        const identity = hash("sha256", "synthetic signer");
        for (const revision of action === "signer" ? [0] : [1, 2, 3, 4, 5])
          authority.change(authority.snapshot(), {
            kind: "checkpoint",
            reservation: pending,
            next: { identity, revision, digest: hash("sha256", String(revision)) },
          });
        if (action === "note")
          authority.change(authority.snapshot(), {
            kind: "retain",
            reservation: pending,
            winner: {
              beforeDigest: hash("sha256", opening),
              note,
              head: { size: position + 1, root: after.root },
              historyDigest: hash("sha256", after.history),
            },
          });
        local = progress(authority.snapshot());
        check("progress");
      } else if (action === "fence") {
        authority.change(prior, { kind: "fence" });
        check(action);
      } else if (action === "restore" || action === "restart") {
        authority.close();
        if (action === "restore") {
          copyFileSync(primary + ".backup", primary);
          copy = spent;
          local = "bare";
        }
        authority = openSqliteCustody(reservation, pins);
        check(action);
      } else {
        const expected = item(rows, observed).s["event"];
        const validate = async () => {
          if (action !== "replace") guardSigning(prior, pins, action, head, pending);
          authority.close();
          try {
            await checkDisplacementFiles(scope, copy, files, opening);
          } finally {
            authority = openSqliteCustody(reservation, pins);
          }
        };
        if (expected === "refused") {
          await assert.rejects(validate(), mismatch);
          assert.deepEqual(authority.snapshot(), prior);
          check("refused");
        } else {
          await validate();
          if (action === "replace") {
            authority.change(prior, { kind: "promote", writer: "new", head, pending });
            copy = { ...spent, successor: "new" };
            check("promote");
          } else {
            assert.equal(action, "new");
            await record(primary, authority, action);
            check("commit");
          }
        }
      }
    }
    assert.equal(observed, rows.length);
    return observed;
  } finally {
    authority.close();
  }
}
const folder = mkdtempSync(join(tmpdir(), "sv-displacement-"));
try {
  let count = 0;
  for (const test of cases) count += await replay(folder, test);
  console.log("Displacement handoff: " + String(count) + " states, 3 unsafe outcomes refused.");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
