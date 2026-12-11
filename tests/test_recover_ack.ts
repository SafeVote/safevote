// Recover the independent acknowledgement of a committed signed slot. The
// ordinary recorder must refuse the same gap before any witness or receipt.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { checkRecording, checkReissue, verifyHead } from "../remote/format2/recording.ts";
import {
  advanceCustody,
  copyCustody,
  type CustodyState,
} from "../remote/format2/reservation-custody.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore, recoverSQLiteAcknowledgment } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { scheduledElection } from "./recording-window.ts";
import { printNote, readNote } from "./reference/log.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, prefixes, view, valid } = amendedFixture(fields);
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const replaced = item(prefixes, 4);
const [, body, key] = item(view.replacements, 0);
const { submission } = draftFixture();
const writer = "sv_first";
const dir = mkdtempSync(join(tmpdir(), "sv-recover-ack-"));
const file = join(dir, "primary #1.sqlite");
const journal = join(dir, "reservation.sqlite");
const retained = join(dir, "prefix.sqlite");
const mismatch = { message: "custody-mismatch" };
let signed = 0;

function unexpected(): never {
  signed++;
  throw Error("unexpected witness or clock");
}

function interrupt(authority: SQLiteCustody, committed = false): SQLiteCustody {
  return {
    ...authority,
    change(prior, action) {
      if (action.kind !== "acknowledge") return authority.change(prior, action);
      if (committed) authority.change(prior, action);
      throw Error("lost-ack");
    },
  };
}

// Commit an actual replacement and then a ballot, with a restart after each.
// The ballot's predecessor is a later row, not the initial opening.
async function commitGap(reissue: boolean) {
  const before = reissue ? opening : replaced;
  const head = await verifyHead(pins, before);
  const authority = openSqliteCustody(journal, pins, reissue ? { writer, head } : undefined);
  const prefix = await openPrefix(retained, pins, reissue ? before : undefined);
  const raw = await openRecordingStore(file, pins, reissue ? before : undefined, unexpected, {
    writer,
    authority: interrupt(authority),
  });
  const store = withRetention(raw, pins, prefix);
  try {
    const note = reissue ? item(fields, 47) : view.rules.note;
    async function witness(text: Buffer) {
      signed++;
      assert.deepEqual(text, readNote(note).text);
      return note;
    }
    await assert.rejects(
      reissue ? store.reissue(head, body, key, witness) : store.record(head, submission, witness),
      /lost-ack/,
    );
    await assert.rejects(store.resume(unexpected), mismatch);
    const prior = authority.snapshot();
    assert.deepEqual(prior.head, head);
    assert.deepEqual(prior.pending, {
      position: head.size,
      payload: reissue ? body : submission,
      credential: reissue ? key : Buffer.alloc(0),
    });
    assert.equal(prior.serial, reissue ? 1 : 3);
    const history = reissue ? replaced : valid;
    assert.deepEqual(prior.winner, {
      beforeDigest: hash("sha256", before),
      note,
      head: await verifyHead(pins, history),
      historyDigest: hash("sha256", history),
    });
    assert.deepEqual((await prefix.read()).history, before);
    return prior;
  } finally {
    store.close();
    prefix.close();
    authority.close();
  }
}

async function recover(prior: CustodyState, reissue: boolean) {
  const authority = openSqliteCustody(journal, pins);
  const prefix = await openPrefix(retained, pins);
  const binding = { writer, authority };
  const history = reissue ? replaced : valid;
  const head = await verifyHead(pins, history);
  assert(prior.pending);
  const saved = advanceCustody(prior, { kind: "acknowledge", reservation: prior.pending, head });
  const reopen = () => openRecordingStore(file, pins, undefined, unexpected, binding);
  const before = readFileSync(file);
  try {
    assert.deepEqual(authority.snapshot(), prior);
    await assert.rejects(reopen(), mismatch);
    // Losing the acknowledgement after retention leaves the original request
    // and its exact successor available. A second interruption can lose only
    // the return from the successful independent compare-and-swap.
    if (reissue) {
      for (const committed of [false, true]) {
        await assert.rejects(
          recoverSQLiteAcknowledgment(
            file,
            pins,
            { writer, authority: interrupt(authority, committed) },
            prefix,
            prior,
          ),
          /lost-ack/,
        );
        assert.deepEqual((await prefix.read()).history, history);
        assert.deepEqual(authority.snapshot(), committed ? saved : prior);
      }
    }
    for (let i = 0; i < (reissue ? 1 : 2); i++) {
      assert.equal(
        await recoverSQLiteAcknowledgment(file, pins, binding, prefix, prior),
        undefined,
      );
      assert.deepEqual(authority.snapshot(), saved);
      assert.deepEqual((await prefix.read()).history, history);
    }
    assert.deepEqual(readFileSync(file), before);
    assert.deepEqual(authority.snapshot().winner, prior.winner);
    const store = withRetention(await reopen(), pins, prefix);
    try {
      const receipt = reissue
        ? await store.reissue(prior.head, body, key, unexpected)
        : await store.record(prior.head, submission, unexpected);
      const checked = reissue
        ? await checkReissue(pins, opening, body, key, item(fields, 47))
        : await checkRecording(pins, replaced, submission, view.rules.note);
      assert.deepEqual(receipt, checked);
      assert.deepEqual(authority.snapshot(), saved);
    } finally {
      store.close();
    }
  } finally {
    prefix.close();
    authority.close();
  }
}

function reorder(bytes: Buffer) {
  const { text, lines } = readNote(bytes);
  return Buffer.from(printNote({ text, lines: lines.toReversed() }));
}

async function refusals(prior: CustodyState) {
  const authority = openSqliteCustody(journal, pins);
  const prefix = await openPrefix(retained, pins);
  const binding = { writer, authority };
  const attempt = (path: string, expected = prior) =>
    recoverSQLiteAcknowledgment(path, pins, binding, prefix, expected);
  const before = await prefix.state();
  try {
    const missing = join(dir, "missing.sqlite");
    await assert.rejects(attempt(missing), { code: "ENOENT" });
    assert(!existsSync(missing));
    await assert.rejects(
      recoverSQLiteAcknowledgment(file, pins, { ...binding, writer: "sv_other" }, prefix, prior),
      mismatch,
    );
    const stale = copyCustody(prior);
    assert(stale.pending);
    stale.pending.payload = Buffer.of(1);
    await assert.rejects(attempt(file, stale), mismatch);
    // Even matching pending snapshots cannot authorize the primary to
    // supply its own winner. This is the state before any note was retained.
    const unchosen = { ...prior, winner: null };
    await assert.rejects(
      recoverSQLiteAcknowledgment(
        file,
        pins,
        { writer, authority: { ...authority, snapshot: () => unchosen } },
        prefix,
        unchosen,
      ),
      mismatch,
    );
    assert.deepEqual(await prefix.state(), before);
    assert.deepEqual(authority.snapshot(), prior);
    // Reordering the two signatures makes another valid note on the same
    // tree. Lean accepts either predecessor and produces the identical final
    // ballot history, so the independent predecessor digest matters too.
    const earlier = reorder(item(fields, 47));
    const other = await checkReissue(pins, opening, body, key, earlier);
    assert(!other.history.equals(replaced));
    assert.deepEqual(
      (await checkRecording(pins, other.history, submission, view.rules.note)).history,
      valid,
    );
    const reordered = reorder(view.rules.note);
    const { history: alternate } = await checkRecording(pins, replaced, submission, reordered);
    assert(!alternate.equals(valid));
    assert.deepEqual(await verifyHead(pins, alternate), await verifyHead(pins, valid));

    // Replace both the slot and its exact result on independent, closed
    // copies. Neither this append nor its predecessor may be substituted.
    const copy = join(dir, "copy.sqlite");
    for (const [position, note, history] of [
      [11, earlier, other.history],
      [12, reordered, alternate],
    ] as const) {
      copyFileSync(file, copy);
      const db = new DatabaseSync(copy);
      try {
        const slot = db.prepare("UPDATE slots SET note=? WHERE position=?");
        const row = db.prepare("UPDATE history SET history=? WHERE size=?");
        assert.equal(slot.run(note, position).changes, 1);
        assert.equal(row.run(history, position + 1).changes, 1);
      } finally {
        db.close();
      }
      const substituted = readFileSync(copy);
      await assert.rejects(attempt(copy), mismatch);
      assert.deepEqual(readFileSync(copy), substituted);
      assert.deepEqual(await prefix.state(), before);
      assert.deepEqual(authority.snapshot(), prior);
    }
    for (const [sql, args] of [
      ["UPDATE election SET custody_id=?", ["ab".repeat(32)]],
      ["UPDATE election SET high=1", []],
      ["DELETE FROM history WHERE size=12", []],
      ["DELETE FROM slots WHERE position=12", []],
      ["UPDATE slots SET note=NULL WHERE position=12", []],
      ["UPDATE slots SET payload=x'01' WHERE position=12", []],
      ["UPDATE slots SET credential=x'01' WHERE position=12", []],
      ["UPDATE slots SET note=? WHERE position=12", [reordered]],
      ["UPDATE history SET history=? WHERE size=13", [alternate]],
      ["INSERT INTO frozen SELECT 1,size,root FROM history WHERE size=13", []],
      ["UPDATE close_binding SET ledger_id=?", ["cd".repeat(32)]],
    ] as const) {
      copyFileSync(file, copy);
      const db = new DatabaseSync(copy);
      try {
        db.exec("PRAGMA foreign_keys=OFF");
        assert.equal(db.prepare(sql).run(...args).changes, 1);
      } finally {
        db.close();
      }
      const damaged = readFileSync(copy);
      await assert.rejects(attempt(copy), /custody-mismatch|stale-prefix|damaged-history/, sql);
      assert.deepEqual(readFileSync(copy), damaged);
      assert.deepEqual(await prefix.state(), before);
      assert.deepEqual(authority.snapshot(), prior);
    }
    const orphan = await openPrefix(join(dir, "tip-only.sqlite"), pins, valid);
    try {
      await assert.rejects(
        recoverSQLiteAcknowledgment(file, pins, binding, orphan, prior),
        /stale-prefix/,
      );
      assert.deepEqual(authority.snapshot(), prior);
    } finally {
      orphan.close();
    }
  } finally {
    prefix.close();
    authority.close();
  }
}

// A reservation made just before close remains eligible for its exact
// acknowledgement. Recovery must compare both clocks without sampling now.
async function cutoff() {
  const electionData = await scheduledElection();
  const { pins: scheduled, history, reissue, replacement, operators } = electionData;
  const head = await verifyHead(scheduled, history);
  const path = join(dir, "scheduled.sqlite");
  const saved = join(dir, "scheduled-prefix.sqlite");
  const authority = openSqliteCustody(join(dir, "scheduled-custody.sqlite"), scheduled, {
    writer,
    head,
  });
  const binding = { writer, authority };
  const prefix = await openPrefix(saved, scheduled, history);
  let now = 199;
  const raw = await openRecordingStore(path, scheduled, history, () => now, {
    writer,
    authority: interrupt(authority),
  });
  const store = withRetention(raw, scheduled, prefix);
  try {
    try {
      await assert.rejects(
        store.reissue(head, reissue, replacement.credential, async () => {
          throw Error("offline");
        }),
        /offline/,
      );
      now = 200;
      await assert.rejects(store.freeze(head), /recording-pending/);
      await assert.rejects(
        store.resume(async (text) => operators.witness(text)),
        /lost-ack/,
      );
    } finally {
      store.close();
    }
    const prior = authority.snapshot();
    assert(prior.pending);
    assert(typeof prefix.retainClock === "function");
    await prefix.retainClock(200, 200);
    const lagging = await openPrefix(join(dir, "lagging.sqlite"), scheduled, history);
    try {
      assert(typeof lagging.retainClock === "function");
      await lagging.retainClock(0, 199);
      await assert.rejects(
        recoverSQLiteAcknowledgment(path, scheduled, binding, lagging, prior),
        /stale-prefix/,
      );
      await lagging.retainClock(199, 199);
      assert.deepEqual((await lagging.read()).history, history);
      assert.deepEqual(authority.snapshot(), prior);
    } finally {
      lagging.close();
    }
    const before = readFileSync(path);
    assert.equal(
      await recoverSQLiteAcknowledgment(path, scheduled, binding, prefix, prior),
      undefined,
    );
    assert.deepEqual(readFileSync(path), before);
    await prefix.retainClock(200, 200);
    const tip = await prefix.read();
    assert.equal(tip.size, head.size + 1);
    assert.deepEqual(
      authority.snapshot(),
      advanceCustody(prior, {
        kind: "acknowledge",
        reservation: prior.pending,
        head: { size: tip.size, root: tip.root },
      }),
    );
  } finally {
    prefix.close();
    authority.close();
  }
}

try {
  await cutoff();
  await recover(await commitGap(true), true);
  const ballot = await commitGap(false);
  await refusals(ballot);
  await recover(ballot, false);
  assert.equal(signed, 2);
  console.log(
    "SQLite recovered exact committed replacement and ballot acknowledgements without signing again.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
