// Stop at each boundary between the primary transaction, the independent
// journal and a real signed checkpoint. Inspect commits from other connections.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { advanceCustody } from "../remote/format2/reservation-custody.ts";
import { checkRecording, verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore, type RecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { checkWinnerRestart } from "./custody-winner.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { printNote, readNote } from "./reference/log.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes } = amendedFixture(fields);
const pins = { definition: pin, election };
const { submission, evidence, changedEvidence } = draftFixture();
const ballot = { position: 12, payload: submission, credential: Buffer.alloc(0) };
const [position, body, credential] = item(view.replacements, 0);
const replacement = { position, payload: body, credential };
const replacementNote = item(fields, 47);
const writer = "sv_first";
const successor = "sv_second";
const mismatch = { message: "custody-mismatch" };
const dir = mkdtempSync(join(tmpdir(), "sv-dispatch-"));

function unexpected(): never {
  assert.fail("unexpected witness request");
}

async function setup(name: string, opening = evidence) {
  const path = join(dir, name + ".sqlite");
  const journal = join(dir, name + "-custody.sqlite");
  const head = await verifyHead(pins, opening);
  const { size } = head;
  const authority = openSqliteCustody(journal, pins, { writer, head });
  function inspect(stage: "empty" | "pending" | "committed") {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const row = db
        .prepare(`
        SELECT (SELECT max(size) FROM history) AS tip,
               count(*) AS slots, count(note) AS signed FROM slots
      `)
        .get();
      assert.deepEqual(
        { ...row },
        {
          tip: size + Number(stage === "committed"),
          slots: Number(stage !== "empty"),
          signed: Number(stage === "committed"),
        },
      );
    } finally {
      db.close();
    }
  }
  function create(hooks: Pick<SQLiteCustody, "id" | "snapshot" | "change"> = authority) {
    return openRecordingStore(path, pins, opening, undefined, { writer, authority: hooks });
  }
  return { path, journal, create, authority, head, inspect };
}

// The authority saves the intent, then the primary loses its transaction.
// Even the original caller cannot turn this discrepancy into a reservation.
async function interruptedReserve() {
  const run = await setup("interrupted");
  const { authority, head, inspect } = run;
  const guarded = await run.create();
  const fault = new DatabaseSync(run.path);
  try {
    // A deferred constraint lets the slot insert succeed and fails COMMIT
    // itself, after the independent journal transaction has finished.
    fault.exec(`
      CREATE TABLE interrupt(id INTEGER REFERENCES election(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER fail_commit AFTER INSERT ON slots BEGIN INSERT INTO interrupt VALUES(2); END;
    `);
    await assert.rejects(
      guarded.record(head, submission, unexpected),
      /FOREIGN KEY constraint failed/,
    );
    fault.exec("DROP TRIGGER fail_commit; DROP TABLE interrupt");
    inspect("empty");
    assert.deepEqual(authority.snapshot().pending, ballot);
    await assert.rejects(guarded.resume(unexpected), mismatch);
    await assert.rejects(guarded.record(head, submission, unexpected), mismatch);
  } finally {
    fault.close();
    guarded.close();
    authority.close();
  }

  const saved = openSqliteCustody(run.journal, pins);
  try {
    assert.deepEqual(saved.snapshot().pending, ballot);
    await assert.rejects(
      openRecordingStore(run.path, pins, undefined, undefined, { writer, authority: saved }),
      mismatch,
    );
    inspect("empty");
    assert.equal(saved.snapshot().serial, 1);
  } finally {
    saved.close();
  }
}

// The primary transaction commits a different credential. A fresh read
// must detect the changed bytes before the first witness call.
async function alteredReservation() {
  const run = await setup("altered");
  const { authority, head, inspect } = run;
  const store = await run.create();
  const fault = new DatabaseSync(run.path);
  try {
    fault.exec(`
      CREATE TRIGGER substitute AFTER INSERT ON slots BEGIN
        UPDATE slots SET credential = x'ff' WHERE position = NEW.position;
      END;
    `);
    await assert.rejects(store.record(head, submission, unexpected), mismatch);
    inspect("pending");
    assert.deepEqual(authority.snapshot().pending, ballot);
    assert.equal(fault.prepare("SELECT hex(credential) AS c FROM slots").get()?.["c"], "FF");
    await assert.rejects(store.resume(unexpected), mismatch);
  } finally {
    fault.close();
    store.close();
    authority.close();
  }
}

// The signer goes offline after both commits. A fence during the next
// request makes even a valid signature unusable by the previous writer.
async function interruptedSigner() {
  const run = await setup("signer", item(prefixes, 3));
  const { authority, head, inspect } = run;
  const old = await run.create();
  try {
    await assert.rejects(
      old.reissue(head, body, credential, async (checkpoint) => {
        assert.deepEqual(checkpoint, readNote(replacementNote).text);
        inspect("pending");
        assert.deepEqual(authority.snapshot().pending, replacement);
        throw Error("signer-offline");
      }),
      /signer-offline/,
    );
    inspect("pending");
    await assert.rejects(
      old.resume(async (checkpoint) => {
        assert.deepEqual(checkpoint, readNote(replacementNote).text);
        authority.change(authority.snapshot(), { kind: "fence" });
        return replacementNote;
      }),
      mismatch,
    );
    inspect("pending");
    const fenced = authority.snapshot();
    assert(fenced.fenced);
    assert.deepEqual(fenced.pending, replacement);
    await assert.rejects(old.resume(unexpected), mismatch);
    authority.change(fenced, { kind: "promote", writer: successor, head, pending: replacement });
    await assert.rejects(old.reissue(head, body, credential, unexpected), mismatch);
    const current = await openRecordingStore(run.path, pins, undefined, undefined, {
      writer: successor,
      authority,
    });
    try {
      const result = await current.resume(async (checkpoint) => {
        assert.deepEqual(checkpoint, readNote(replacementNote).text);
        return replacementNote;
      });
      assert.deepEqual(result?.history, evidence);
      inspect("committed");
      assert.equal(authority.snapshot().pending, null);
      assert.deepEqual(await current.reissue(head, body, credential, unexpected), result);
      await assert.rejects(old.reissue(head, body, credential, unexpected), mismatch);

      // Interrupt the following ballot. Recovery must verify the earlier
      // replacement internally, finish the exact ballot and only then return.
      const before = await current.head();
      await assert.rejects(
        current.record(before, submission, async () => {
          throw Error("ballot-offline");
        }),
        /ballot-offline/,
      );
      assert.deepEqual(authority.snapshot().pending, ballot);
      await assert.rejects(current.reissue(head, body, credential, unexpected), mismatch);
      const recovered = await current.recoverPoll(
        item(prefixes, 3),
        body,
        credential,
        async (checkpoint) => {
          assert.deepEqual(checkpoint, readNote(view.rules.note).text);
          return view.rules.note;
        },
      );
      assert.deepEqual(recovered.head.history, changedEvidence);
      assert.deepEqual(recovered.replacement?.result, result);
      const acknowledged = authority.snapshot();
      assert.equal(acknowledged.pending, null);
      assert.deepEqual(acknowledged.head, { size: 13, root: recovered.head.root });
      assert.deepEqual(await current.reissue(head, body, credential, unexpected), result);
      assert.deepEqual(authority.snapshot(), acknowledged);
    } finally {
      current.close();
    }
  } finally {
    old.close();
    authority.close();
  }
}

// An exact retry can release the durable result only if the separate
// acknowledgement actually committed. A plausible reply alone is insufficient.
async function interruptedAcknowledgement(fault: "lost-reply" | "missing-write" | "offline") {
  const run = await setup(fault);
  const saved = fault === "lost-reply";
  const { authority, head, inspect } = run;
  let signatures = 0;
  const guarded = await run.create({
    id: authority.id,
    snapshot: () => authority.snapshot(),
    change(prior, action) {
      if (action.kind !== "acknowledge") return authority.change(prior, action);
      inspect("committed");
      assert.deepEqual(action.reservation, ballot);
      if (fault === "missing-write") return advanceCustody(prior, action);
      if (saved) authority.change(prior, action);
      throw Error("ack-interrupted");
    },
  });
  try {
    await assert.rejects(
      guarded.record(head, submission, async (checkpoint) => {
        signatures++;
        assert.deepEqual(checkpoint, readNote(view.rules.note).text);
        inspect("pending");
        assert.deepEqual(authority.snapshot().pending, ballot);
        return view.rules.note;
      }),
      fault === "missing-write" ? mismatch : /ack-interrupted/,
    );
    assert.equal(signatures, 1);
    if (!saved) await assert.rejects(guarded.record(head, submission, unexpected), mismatch);
    inspect("committed");
  } finally {
    guarded.close();
    authority.close();
  }

  const journal = openSqliteCustody(run.journal, pins);
  try {
    const before = journal.snapshot();
    assert.equal(before.serial, saved ? 2 : 1);
    assert.deepEqual(before.pending, saved ? null : ballot);
    const open = () =>
      openRecordingStore(run.path, pins, undefined, undefined, { writer, authority: journal });
    if (saved) {
      const store = await open();
      try {
        const receipt = await store.record(head, submission, unexpected);
        assert.deepEqual(receipt.history, changedEvidence);
        assert.deepEqual(before.head, { size: 13, root: receipt.root });
        assert.deepEqual(journal.snapshot(), before);
        journal.close();
        await assert.rejects(store.record(head, submission, unexpected), /custody-closed/);
      } finally {
        store.close();
      }
    } else {
      await assert.rejects(open(), mismatch);
      assert.deepEqual(journal.snapshot(), before);
      journal.close();
      await assert.rejects(open(), /custody-closed/);
    }
    inspect("committed");
  } finally {
    journal.close();
  }
}

function interruptCompletion(db: DatabaseSync, enabled: boolean) {
  // The new history has been inserted, but the note has not.
  db.exec(
    enabled
      ? `CREATE TRIGGER fail_completion BEFORE UPDATE OF note ON slots BEGIN
         SELECT RAISE(ABORT, 'interrupted-completion');
       END`
      : "DROP TRIGGER fail_completion",
  );
}

// Both witness requests are in flight before either reply arrives. After
// rollback, only a byte-identical reply can complete the retained request.
async function delayedReply(identical: boolean) {
  const run = await setup(identical ? "identical" : "different");
  const { head, authority, inspect } = run;
  const other = openSqliteCustody(run.journal, pins);
  const first = await run.create();
  const second = await openRecordingStore(run.path, pins, undefined, undefined, {
    writer,
    authority: other,
  });
  const db = new DatabaseSync(run.path);
  const note = view.rules.note;
  const { text, lines } = readNote(note);
  const delayed = identical
    ? Buffer.from(note)
    : Buffer.from(printNote({ text, lines: lines.toReversed() }));
  let calls = 0;
  async function dispatch(store: RecordingStore) {
    const called = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<Buffer>();
    const result = store.record(head, submission, async (checkpoint) => {
      assert(++calls <= 2);
      assert.deepEqual(checkpoint, text);
      called.resolve();
      return reply.promise;
    });
    await Promise.race([called.promise, result.then(() => assert.fail("missing witness request"))]);
    return { result, reply };
  }
  try {
    const a = await dispatch(first);
    const b = await dispatch(second);
    interruptCompletion(db, true);
    a.reply.resolve(note);
    await assert.rejects(a.result, /interrupted-completion/);
    interruptCompletion(db, false);
    inspect("pending");
    const retained = other.snapshot();
    assert.deepEqual(retained.pending, ballot);
    assert.deepEqual(retained.winner?.note, note);
    if (!identical) {
      // The alternate note is genuine and agrees on the checkpoint root.
      const alternate = await checkRecording(pins, evidence, submission, delayed);
      assert.equal(alternate.root, retained.winner?.head.root);
      assert(!alternate.history.equals(changedEvidence));
    }
    b.reply.resolve(delayed);
    if (!identical) {
      await assert.rejects(b.result, mismatch);
      assert.deepEqual(other.snapshot(), retained);
      inspect("pending");
    }
    const receipt = identical ? await b.result : await second.resume(unexpected);
    assert.deepEqual(receipt?.history, changedEvidence);
    inspect("committed");
    assert.equal(authority.snapshot().pending, null);
    assert.deepEqual(authority.snapshot().winner, retained.winner);
    assert.deepEqual(await first.record(head, submission, unexpected), receipt);
    assert.equal(calls, 2);
  } finally {
    db.close();
    first.close();
    second.close();
    authority.close();
    other.close();
  }
}

try {
  await interruptedReserve();
  await alteredReservation();
  await interruptedSigner();
  await delayedReply(true);
  await delayedReply(false);
  const path = join(dir, "winner-primary.sqlite");
  await checkWinnerRestart(dir, writer, async (scope, initial, binding) => {
    const store = await openRecordingStore(path, scope, initial, undefined, binding);
    const db = new DatabaseSync(path);
    return {
      store,
      async interrupt(enabled) {
        interruptCompletion(db, enabled);
      },
      async inspect(slot, note, histories) {
        const row = db
          .prepare(
            "SELECT note, (SELECT count(*) FROM history) AS histories FROM slots WHERE position=?",
          )
          .get(slot);
        assert.deepEqual({ ...row }, { note: note && new Uint8Array(note), histories });
      },
      async disconnect() {
        db.close();
      },
    };
  });
  await interruptedAcknowledgement("offline");
  await interruptedAcknowledgement("missing-write");
  await interruptedAcknowledgement("lost-reply");
  console.log("SQLite custody gates signing and release across interruption, restart and handoff.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
