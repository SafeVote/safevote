// A real 11 -> 12 signed reissue. Observe the primary, retained prefix and
// reservation authority separately, without asking a recorder to repair them.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decodeDelta } from "../../remote/format2/prefix-delta.ts";
import { openPrefix, type PrefixStore } from "../../remote/format2/prefix.ts";
import { checkReissue, verifyHead } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody, type SQLiteCustody } from "../../remote/format2/sqlite-custody.ts";
import {
  openRecordingStore,
  recoverSQLiteAcknowledgment,
  type RecordingStore,
} from "../../remote/format2/store.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { item } from "../../tests/helpers.ts";
import { printNote, readNote } from "../../tests/reference/log.ts";
import { trace } from "./trace.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { view, prefixes, pin, election } = amendedFixture(fields);
const pins = { definition: pin, election };
const opening = item(prefixes, 3),
  winner = item(prefixes, 4);
const [position, payload, credential] = item(view.replacements, 0);
const note = item(fields, 47);
const head = await verifyHead(pins, opening);
const result = await checkReissue(pins, opening, payload, credential, note);
assert.deepEqual(result.history, winner);
const retainedWinner = {
  beforeDigest: hash("sha256", opening),
  note,
  head: { size: position + 1, root: result.root },
  historyDigest: hash("sha256", winner),
};
const damaged = Buffer.from(credential);
damaged.writeUInt8(damaged.readUInt8(0) ^ 1);
const writer = "sv_first";
const mismatch = { message: "custody-mismatch" };
const interrupted = Error("lost-reply");

function label(history: unknown) {
  assert(history instanceof Uint8Array);
  if (opening.equals(history)) return "O";
  assert(winner.equals(history));
  return "A";
}
function unexpected(): never {
  assert.fail("recovery must not sign or repeat a durable change");
}

async function replay(dir: string, name: "interruptedTest" | "mismatchedTest" | "staleTest") {
  const rows = trace(dir, "append-ack", "appendAck", name);
  const path = join(dir, name);
  const journal = path + ".journal",
    retained = path + ".prefix";
  let authority = openSqliteCustody(journal, pins, { writer, head });
  let prefix = await openPrefix(retained, pins, opening);
  let store: RecordingStore | undefined;
  let i = 0,
    calls = 0;
  function check(event: string) {
    const db = new DatabaseSync(path, { readOnly: true });
    const copy = new DatabaseSync(retained, { readOnly: true });
    try {
      const primary = label(
        db.prepare("SELECT history FROM history ORDER BY size DESC LIMIT 1").get()?.["history"],
      );
      const slots = db.prepare("SELECT position,payload,credential,note FROM slots").all();
      assert.equal(slots.length, 1);
      const slot = item(slots, 0);
      assert.equal(slot["position"], position);
      assert.deepEqual(slot["payload"], Uint8Array.from(payload));
      assert.deepEqual(slot["note"], primary === "A" ? Uint8Array.from(note) : null);
      const key = slot["credential"];
      assert(key instanceof Uint8Array && (credential.equals(key) || damaged.equals(key)));
      let history: Buffer | undefined;
      for (const row of copy.prepare("SELECT history FROM prefix ORDER BY size").all()) {
        const bytes = row["history"];
        assert(bytes instanceof Uint8Array);
        history = decodeDelta(history, bytes);
      }
      const state = authority.snapshot();
      const acknowledged = state.pending === null;
      assert.equal(state.serial, 1 + Number(acknowledged) + Number(state.fenced));
      assert.deepEqual(state.pending, acknowledged ? null : { position, payload, credential });
      assert.deepEqual(state.head, acknowledged ? retainedWinner.head : head);
      assert.deepEqual(state.winner, primary === "A" ? retainedWinner : null);
      assert.deepEqual(
        item(rows, i),
        {
          primary,
          slot: credential.equals(key) ? "A" : "B",
          kept: label(history),
          acknowledged,
          fenced: state.fenced,
          checked: ["checked", "retain", "fence"].includes(event),
          ready: event === "open" || event === "reply",
          event,
          reply: event === "reply" ? "A" : "",
          calls: { "#bigint": String(calls) },
        },
        name + " state " + i,
      );
      i++;
    } finally {
      copy.close();
      db.close();
    }
  }
  function restart() {
    store?.close();
    store = undefined;
    authority.close();
    prefix.close();
    authority = openSqliteCustody(journal, pins);
  }
  async function reopen() {
    restart();
    prefix = await openPrefix(retained, pins);
    check("restart");
  }
  const startup = () => openRecordingStore(path, pins, undefined, undefined, { writer, authority });
  async function blocked() {
    await assert.rejects(startup(), mismatch);
    check("refused");
  }

  try {
    const initial = await openRecordingStore(path, pins, opening, undefined, {
      writer,
      authority: {
        ...authority,
        change(prior, action) {
          if (action.kind === "acknowledge") throw interrupted;
          return authority.change(prior, action);
        },
      },
    });
    store = withRetention(initial, pins, prefix);
    await assert.rejects(
      store.reissue(head, payload, credential, async (text) => {
        assert.deepEqual(text, readNote(note).text);
        check("reserved");
        calls++;
        return note;
      }),
      interrupted,
    );
    check("commit");
    const expected = authority.snapshot();
    const recover = (copy: PrefixStore, change: SQLiteCustody["change"]) =>
      recoverSQLiteAcknowledgment(
        path,
        pins,
        { writer, authority: { ...authority, change } },
        copy,
        expected,
      );
    if (name === "interruptedTest") {
      await assert.rejects(store.reissue(head, payload, credential, unexpected), mismatch);
      check("refused");
      await reopen();
      await blocked();
    } else if (name === "mismatchedTest") {
      await reopen();
      const db = new DatabaseSync(path);
      try {
        assert.equal(db.prepare("UPDATE slots SET credential=?").run(damaged).changes, 1);
      } finally {
        db.close();
      }
      check("damage");
      await assert.rejects(recover(prefix, unexpected), mismatch);
      check("refused");
      assert.equal(i, rows.length);

      // Additional byte-level control after the trace. Restore the original
      // request but replace both the note and its matching signed history.
      const { text, lines } = readNote(note);
      const other = Buffer.from(printNote({ text, lines: lines.toReversed() }));
      const alternate = await checkReissue(pins, opening, payload, credential, other);
      assert.equal(alternate.root, result.root);
      assert(!alternate.history.equals(winner));
      const swapped = new DatabaseSync(path);
      try {
        const slot = swapped.prepare("UPDATE slots SET credential=?,note=?");
        const row = swapped.prepare("UPDATE history SET history=? WHERE size=?");
        assert.equal(slot.run(credential, other).changes, 1);
        assert.equal(row.run(alternate.history, position + 1).changes, 1);
      } finally {
        swapped.close();
      }
      await assert.rejects(recover({ ...prefix, retain: unexpected }, unexpected), mismatch);
      assert.deepEqual(authority.snapshot(), expected);
      assert.deepEqual((await prefix.read()).history, opening);
      return i;
    } else {
      store.close();
      store = undefined;
    }
    const fence = name === "staleTest";
    await assert.rejects(
      recover(
        {
          ...prefix,
          async retain(history) {
            check("checked");
            const tip = await prefix.retain(history);
            check("retain");
            if (!fence) throw interrupted;
            authority.change(expected, { kind: "fence" });
            check("fence");
            return tip;
          },
        },
        unexpected,
      ),
      fence ? mismatch : interrupted,
    );
    if (fence) {
      // The weakened model writes despite an intervening fence.
      assert.equal(item(rows, i)["acknowledged"], true);
      assert.equal(rows.length, i + 1);
      assert.deepEqual(authority.snapshot(), {
        ...expected,
        fenced: true,
        serial: expected.serial + 1,
      });
      return i;
    }
    await reopen();
    await blocked();
    await assert.rejects(
      recover({ ...prefix, retain: unexpected }, (prior, action) => {
        check("checked");
        assert.equal(action.kind, "acknowledge");
        authority.change(prior, action);
        throw interrupted;
      }),
      interrupted,
    );
    check("ack");
    await reopen();
    assert.equal(await recover({ ...prefix, retain: unexpected }, unexpected), undefined);
    check("replay");
    store = withRetention(await startup(), pins, prefix);
    check("open");
    assert.deepEqual(await store.reissue(head, payload, credential, unexpected), result);
    check("reply");
    assert.equal(i, rows.length);
    return i;
  } finally {
    store?.close();
    prefix.close();
    authority.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-append-ack-"));
try {
  const normal = (await replay(dir, "interruptedTest")) + (await replay(dir, "mismatchedTest"));
  const control = await replay(dir, "staleTest");
  console.log(
    "Append recovery matched " +
      normal +
      " states in two traces and " +
      control +
      " before refusing the stale acknowledgment.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
