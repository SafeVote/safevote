// Retain one genuine voting signature, then terminate successive keyless
// processes just before and after the recorder WAL commit and after the
// separate acknowledgement. Every restart must use the original bytes.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareCanvassClose, prepareVotingClose } from "../remote/format2/close.ts";
import { closeContext } from "../remote/format2/finalize.ts";
import { frame, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { crash, killAtCommit, recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

async function interrupt(path: string, pins: Pins, phase: string) {
  const { ledger, authority, prepare } = await recorder(path, pins);
  const head = authority.snapshot().head;
  const winner = ledger.snapshot().voting;
  assert(winner?.response && !winner.acknowledged);
  const retained = new Uint8Array(winner.response);
  killAtCommit(phase, (db) => {
    if (db.location() === path && (phase === "before" || phase === "after")) {
      const row = db.prepare("SELECT request,response FROM journal WHERE stage='voting'").get();
      if (!row) return undefined;
      assert.equal(db.prepare("PRAGMA journal_mode").get()?.["journal_mode"], "wal");
      assert.deepEqual(row["request"], new Uint8Array(winner.request));
      assert.deepEqual(row["response"], retained);
      assert.equal(ledger.snapshot().serial, 5);
      return phase;
    }
    if (db.location() === path + ".ledger" && phase === "ack") {
      const ack = db.prepare("SELECT 1 FROM close_custody WHERE serial=6 AND voting_ack=1").get();
      if (ack) return "after";
    }
    return undefined;
  });
  await prepare(head, ledger, "rehearsal", unexpected);
  assert.fail("unsigned canvass returned before the selected interruption");
}

async function exercise(path: string) {
  const { pins, history, operators } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const statement = await prepareVotingClose(pins, history);
  const first = await recorder(path, pins, { ...head, history });
  let calls = 0;
  let response: Buffer | undefined;
  let expected: Buffer | undefined;
  try {
    await first.bind(head, first.ledger);
    await assert.rejects(
      first.prepare(
        head,
        {
          ...first.ledger,
          change(state, action) {
            const saved = first.ledger.change(state, action);
            if (action.stage === "voting" && action.kind === "retain")
              throw Error("lost-retain-reply");
            return saved;
          },
        },
        "rehearsal",
        async (message) => {
          assert.equal(++calls, 1);
          assert.equal(first.ledger.snapshot().serial, 4);
          assert.deepEqual(message, statement);
          const signed = await operators.voting(message);
          response = Buffer.concat([frame(signed.entry), frame(signed.body)]);
          expected = await prepareCanvassClose(pins, history, signed);
          return signed;
        },
      ),
      /lost-retain-reply/,
    );
  } finally {
    first.close();
  }
  assert(response && expected);
  const context = closeContext(pins, head, "rehearsal");
  const pair = {
    request: Buffer.concat([context, frame(Buffer.from("voting")), frame(statement)]),
    response,
  };
  const freeze = {
    request: Buffer.concat([context, frame(Buffer.from("freeze")), frame(history)]),
    response: Buffer.of(1),
  };

  for (const phase of ["before", "after", "ack"]) {
    crash(import.meta.url, path, pins, phase);
    const resumed = await recorder(path, pins);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const saved = resumed.ledger.snapshot();
      assert.equal(saved.serial, phase === "ack" ? 6 : 5);
      assert.deepEqual(saved.freeze, { ...freeze, acknowledged: true });
      assert.deepEqual(saved.voting, { ...pair, acknowledged: phase === "ack" });
      assert.deepEqual(await resumed.prefix.state(), { ...head, history, frozen: true });
      const rows = db.prepare("SELECT stage,request,response FROM journal ORDER BY stage").all();
      assert.equal(rows.length, phase === "before" ? 1 : 2);
      for (const [index, row] of rows.entries()) {
        const wanted = index === 0 ? freeze : pair;
        assert.equal(row["stage"], index === 0 ? "freeze" : "voting");
        assert.deepEqual(row["request"], new Uint8Array(wanted.request));
        assert.deepEqual(row["response"], new Uint8Array(wanted.response));
      }
      if (phase === "ack") {
        assert.deepEqual(
          await resumed.prepare(head, resumed.ledger, "rehearsal", unexpected),
          expected,
        );
        assert.deepEqual(resumed.ledger.snapshot(), saved);
      }
    } finally {
      db.close();
      resumed.close();
    }
  }
  assert.equal(calls, 1);
}

const [, , path, definition, election, phase] = process.argv;
if (path && definition && election && phase) {
  await interrupt(path, { definition, election }, phase);
} else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-recorder-signature-crash-")));
  try {
    await exercise(join(dir, "recorder.sqlite"));
    console.log(
      "One voting signature survived recorder WAL interruption and a lost acknowledgement.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
