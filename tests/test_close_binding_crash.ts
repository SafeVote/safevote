// Only the child intercepts COMMIT. It has the public pins and paths, no
// signing keys. Each restart continues from the previous child's last write.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { crash, killAtCommit, recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const mismatch = { message: "custody-mismatch" };

async function interrupt(path: string, pins: Pins, phase: string) {
  const { ledger, authority, bind } = await recorder(path, pins);
  const head = authority.snapshot().head;
  killAtCommit(phase, (db) => {
    if (db.location() === path && (phase === "before" || phase === "after")) {
      assert.equal(
        db.prepare("SELECT ledger_id FROM close_binding").get()?.["ledger_id"],
        ledger.id,
      );
      const intent = authority.closeBinding();
      assert(intent && !intent.acknowledged && intent.binding.id === ledger.id);
      return phase;
    }
    if (db.location() === path + ".authority") {
      const row = db.prepare("SELECT close_id,close_ack FROM custody").get();
      assert.equal(row?.["close_id"], ledger.id);
      if (
        (phase === "intent" && row?.["close_ack"] === 0) ||
        (phase === "ack" && row?.["close_ack"] === 1)
      )
        return "after";
    }
    return undefined;
  });
  await bind(head, ledger);
  assert.fail("binding returned without reaching the selected commit");
}

async function exercise(path: string) {
  const { pins, history } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const first = await recorder(path, pins, { ...head, history });
  const historyDigest = createHash("sha256").update(history).digest("hex");
  const { id, reservationId } = first.ledger;
  try {
    openSqliteCloseCustody(path + ".other", pins, first.authority, true).close();
    assert.equal(first.authority.closeBinding(), null);
  } finally {
    first.close();
  }

  for (const phase of ["intent", "before", "after", "ack"]) {
    crash(import.meta.url, path, pins, phase);
    const resumed = await recorder(path, pins);
    const other = openSqliteCloseCustody(path + ".other", pins, resumed.authority);
    const db = new DatabaseSync(path, { readOnly: true });
    const bound = phase === "after" || phase === "ack";
    const acknowledged = phase === "ack";
    function check() {
      assert.deepEqual(resumed.authority.closeBinding(), {
        binding: { id, reservationId, pins, head, historyDigest },
        acknowledged,
      });
      const row = db.prepare("SELECT * FROM close_binding").get();
      assert.deepEqual(
        { ...row },
        {
          id: 1,
          ledger_id: bound ? id : null,
          reservation_id: bound ? reservationId : null,
          definition: bound ? pins.definition : null,
          code: bound ? pins.election : null,
          size: bound ? head.size : null,
          root: bound ? head.root : null,
          history_digest: bound ? historyDigest : null,
        },
      );
      assert.equal(db.prepare("SELECT 1 FROM journal").get(), undefined);
      assert.equal(resumed.ledger.snapshot().serial, 0);
      assert.deepEqual(resumed.ledger.snapshot(), other.snapshot());
    }
    try {
      assert.notEqual(id, other.id);
      assert.equal(resumed.ledger.id, id);
      assert.deepEqual(await resumed.prefix.state(), { ...head, history, frozen: true });
      check();
      await assert.rejects(resumed.bind(head, other), mismatch);
      await assert.rejects(resumed.prepare(head, other, "rehearsal", unexpected), mismatch);
      if (acknowledged) await resumed.bind(head, resumed.ledger);
      else
        await assert.rejects(
          resumed.prepare(head, resumed.ledger, "rehearsal", unexpected),
          mismatch,
        );
      check();
    } finally {
      db.close();
      other.close();
      resumed.close();
    }
  }
}

const [, , path, definition, election, phase] = process.argv;
if (path && definition && election && phase) {
  await interrupt(path, { definition, election }, phase);
} else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-close-binding-crash-")));
  try {
    await exercise(join(dir, "recorder.sqlite"));
    console.log(
      "Recorder binding survived process loss at intent, primary commit and acknowledgement.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
