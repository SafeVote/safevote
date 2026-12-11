// Terminate the ledger writer on both sides of each real SQLite commit.
// An append child receives only its own public row. A compaction child
// must replay the two committed rows without contacting any signer.
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkCount, proposeCount } from "../remote/format2/close.ts";
import { closeContext } from "../remote/format2/finalize.ts";
import { frame, matchSignedRow, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { rehearseSum } from "../remote/format2/sum.ts";
import { item } from "./helpers.ts";
import { crash, killAtCommit, recorder, unexpected } from "./recorder-crash.ts";
import { twoContestFixture } from "./two-contest-fixture.ts";

const blocked = { voting: unexpected, canvass: unexpected, count: unexpected, witness: unexpected };

async function interrupt(path: string, pins: Pins, phase: string) {
  const [point, step] = phase.split("-");
  assert(point === "before" || point === "after");
  assert(step === "0" || step === "1" || step === "compact");
  const { authority, ledger, tally } = await recorder(path, pins);
  const head = authority.snapshot().head;
  const compact = step === "compact";
  const index = compact ? 2 : Number(step);
  assert.equal(ledger.snapshot().countPrefix.length, index);
  let calls = 0;
  async function supply(message: Buffer) {
    assert.equal(++calls, 1);
    const state = ledger.snapshot();
    assert.equal(state.serial, 16);
    assert.equal(state.countPrefix.length, index);
    const pair = readFileSync(path + ".pair");
    const end = 4 + pair.readUInt32BE();
    const entry = pair.subarray(4, end);
    const body = pair.subarray(end + 4);
    assert.deepEqual(Buffer.concat([frame(entry), frame(body)]), pair);
    await matchSignedRow(pins, message, entry, body);
    return { entry, body };
  }

  killAtCommit(phase, (db) => {
    if (db.location() !== path + ".ledger") return undefined;
    const target = db
      .prepare(
        "SELECT 1 FROM close_custody WHERE serial=? AND (SELECT count(*) FROM count_prefix)=?",
      )
      .get(compact ? 17 : 16, compact ? 0 : index + 1);
    if (!target) return undefined;
    assert.equal(calls, compact ? 0 : 1);
    return point;
  });
  await tally(head, ledger, "rehearsal", compact ? blocked : { ...blocked, count: supply });
  assert.fail("tally returned before the selected count commit");
}

async function exercise(path: string) {
  const { pins, history, operators } = await twoContestFixture();
  const head = await verifyHead(pins, history);
  const setup = await recorder(path, pins, { ...head, history });
  let closed: Buffer;
  try {
    await setup.bind(head, setup.ledger);
    closed = await setup.closed(head, setup.ledger, "rehearsal", operators);
    assert.equal(setup.ledger.snapshot().serial, 12);
  } finally {
    setup.close();
  }
  const { statements } = await rehearseSum(pins, closed);
  assert.equal(statements.length, 2);
  const signed = [
    await operators.count(item(statements, 0)),
    await operators.count(item(statements, 1)),
  ];
  const pairs = signed.map(({ entry, body }) => Buffer.concat([frame(entry), frame(body)]));
  const batch = Buffer.concat(pairs);
  const request = Buffer.concat([
    closeContext(pins, head, "rehearsal"),
    frame(Buffer.from("counts")),
    frame(Buffer.concat(statements.map((statement) => frame(statement)))),
  ]);

  for (const step of [0, 1, "compact"] as const) {
    if (step !== "compact") writeFileSync(path + ".pair", item(pairs, step), { flag: "wx" });
    for (const point of ["before", "after"]) {
      crash(import.meta.url, path, pins, point + "-" + step);
      const resumed = await recorder(path, pins);
      const primary = new DatabaseSync(path, { readOnly: true });
      try {
        const saved = resumed.ledger.snapshot();
        const compacted = step === "compact" && point === "after";
        const length = step === "compact" ? 2 : step + Number(point === "after");
        assert.equal(saved.serial, compacted ? 17 : 16);
        assert.deepEqual(saved.countPrefix, compacted ? [] : pairs.slice(0, length));
        assert.deepEqual(saved.counts, {
          request,
          response: compacted ? batch : null,
          acknowledged: false,
        });
        assert.equal(saved["count-witness"], null);
        assert.deepEqual(
          primary
            .prepare("SELECT stage FROM journal ORDER BY stage")
            .all()
            .map((r) => r["stage"]),
          ["canvass", "close-witness", "freeze", "guardians", "voting"],
        );
      } finally {
        primary.close();
        resumed.close();
      }
    }
    if (step !== "compact") unlinkSync(path + ".pair");
  }

  const checkpoint = await proposeCount(pins, closed, signed);
  const final = await recorder(path, pins);
  let note: Uint8Array | undefined;
  let tally: Buffer;
  try {
    const result = await final.tally(head, final.ledger, "rehearsal", {
      ...blocked,
      async witness(message) {
        assert.equal(note, undefined);
        assert.deepEqual(message, checkpoint);
        assert.deepEqual(final.ledger.snapshot().counts, {
          request,
          response: batch,
          acknowledged: true,
        });
        note = await operators.witness(message);
        return note;
      },
    });
    assert(note);
    assert.deepEqual(result.closed, closed);
    tally = await checkCount(pins, closed, note, signed);
    assert.deepEqual(result.tally, tally);
    assert.equal(final.ledger.snapshot().serial, 21);
  } finally {
    final.close();
  }
  const replay = await recorder(path, pins);
  try {
    assert.deepEqual(await replay.tally(head, replay.ledger, "rehearsal", blocked), {
      closed,
      tally,
    });
  } finally {
    replay.close();
  }
}

const [, , path, definition, election, phase] = process.argv;
if (path && definition && election && phase) {
  await interrupt(path, { definition, election }, phase);
} else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-count-crash-")));
  try {
    await exercise(join(dir, "recorder.sqlite"));
    console.log(
      "Six process deaths preserved the exact count prefix, compacted batch and signer-free tally replay.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
