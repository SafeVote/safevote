// Competing recorder connections supply real randomized signatures. Observe
// the actual journal separately from the independent choice of a winner.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  prepareCanvassClose,
  prepareVotingClose,
  type SignedRow,
} from "../remote/format2/close.ts";
import type { Operators } from "../remote/format2/operator.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { setupTestElection } from "./setup-election.ts";

const { pins, history, operators } = await setupTestElection();
const head = await verifyHead(pins, history);
const statement = await prepareVotingClose(pins, history);
const dir = mkdtempSync(join(tmpdir(), "sv-recorder-race-"));
const writer = "sv_first";
const mismatch = { message: "custody-mismatch" };
function unexpected(): never {
  assert.fail("unexpected signing call");
}
function response(row: SignedRow) {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

async function connect(name: string, create = false) {
  const path = join(dir, name);
  const opening = create ? history : undefined;
  const authority = openSqliteCustody(
    path + ".authority",
    pins,
    create ? { writer, head } : undefined,
  );
  const prefix = await openPrefix(path + ".prefix", pins, opening);
  const raw = await openRecordingStore(path, pins, opening, undefined, { writer, authority });
  const store = withRetention(raw, pins, prefix);
  assert(typeof store.bindClose === "function" && typeof store.prepareCanvass === "function");
  if (create) await store.freeze(head);
  const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority, create);
  if (create) await store.bindClose(head, ledger);
  const db = new DatabaseSync(path);
  const prepare = store.prepareCanvass.bind(store);
  return {
    db,
    ledger,
    run: (sign: Operators["voting"] = unexpected) => prepare(head, ledger, "rehearsal", sign),
    rows: () => db.prepare("SELECT stage, request, response FROM journal ORDER BY stage").all(),
    close: () => {
      db.close();
      store.close();
      ledger.close();
      prefix.close();
      authority.close();
    },
  };
}

async function competingReplies() {
  const slow = await connect("race", true);
  const fast = await connect("race");
  try {
    let chosen: Buffer | undefined;
    let winner: SignedRow | undefined;
    const delayed = await slow.run(async (message) => {
      assert.deepEqual(message, statement);
      const losing = await operators.voting(message);
      // Complete the other connection while the first signer is outstanding.
      chosen = await fast.run(async (other) => {
        assert.deepEqual(other, statement);
        assert.equal(fast.ledger.snapshot().serial, 4);
        winner = await operators.voting(other);
        return winner;
      });
      assert.equal(slow.ledger.snapshot().serial, 6);
      assert.notDeepEqual(chosen, await prepareCanvassClose(pins, history, losing));
      return losing;
    });
    assert(winner && chosen);
    assert.deepEqual(delayed, chosen);
    assert.deepEqual(chosen, await prepareCanvassClose(pins, history, winner));
    const state = fast.ledger.snapshot();
    assert.equal(state.serial, 6);
    assert.deepEqual(slow.ledger.snapshot(), state);
    const vote = state.voting;
    assert(vote?.acknowledged);
    assert.deepEqual(vote.response, response(winner));
    const rows = slow.rows();
    assert.deepEqual(
      rows.map((row) => row["stage"]),
      ["freeze", "voting"],
    );
    assert.deepEqual(rows[1]?.["request"], new Uint8Array(vote.request));
    assert.deepEqual(rows[1]?.["response"], new Uint8Array(vote.response));
    assert.deepEqual(await fast.run(), chosen);
    assert.deepEqual(slow.rows(), rows);
    assert.deepEqual(slow.ledger.snapshot(), state);
  } finally {
    fast.close();
    slow.close();
  }
}

async function alteredWrite() {
  const first = await connect("trigger", true);
  let signed: SignedRow | undefined;
  try {
    // INSERT reports success, but its readback must include the trigger's edit.
    first.db.exec(`CREATE TRIGGER alter_vote AFTER INSERT ON journal
      WHEN NEW.stage='voting' BEGIN
        UPDATE journal SET response=x'00' WHERE stage='voting';
      END`);
    await assert.rejects(
      first.run(async (message) => {
        assert.deepEqual(message, statement);
        assert(!signed);
        signed = await operators.voting(message);
        return signed;
      }),
      mismatch,
    );
    assert(signed);
    const retained = first.ledger.snapshot();
    assert.equal(retained.serial, 5);
    assert.deepEqual(retained.voting?.response, response(signed));
    assert.equal(retained.voting?.acknowledged, false);
    const cut = first.rows();
    assert.deepEqual(
      cut.map((row) => row["stage"]),
      ["freeze"],
    );
    await assert.rejects(first.run(), mismatch);
    assert.deepEqual(first.rows(), cut);
    assert.deepEqual(first.ledger.snapshot(), retained);
    first.db.exec("DROP TRIGGER alter_vote");
  } finally {
    first.close();
  }
  const retry = await connect("trigger");
  try {
    assert.deepEqual(await retry.run(), await prepareCanvassClose(pins, history, signed));
    const complete = retry.ledger.snapshot();
    assert.equal(complete.serial, 6);
    assert(complete.voting?.acknowledged);
    assert.deepEqual(retry.rows()[1]?.["response"], new Uint8Array(response(signed)));
  } finally {
    retry.close();
  }
}

try {
  await competingReplies();
  await alteredWrite();
  console.log("SQLite recorders agreed on one voting signature and rejected altered close rows.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
