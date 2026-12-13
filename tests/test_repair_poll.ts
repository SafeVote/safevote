import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repairPoll } from "./repair-poll.ts";

const folder = mkdtempSync(join(tmpdir(), "safevote-repair-poll-"));
try {
  const poll = await repairPoll(folder);
  try {
    poll.advance(150);
    const before = await poll.open();
    const first = await before.voter.cast(await before.voter.head(), poll.first);
    assert.equal(poll.signed(), 1);
    await poll.stop();
    const after = await poll.open();
    poll.advance(151);
    const tip = await after.voter.head();
    assert.deepEqual(tip.history, first.history);
    const second = await after.voter.cast(tip, poll.second);
    assert.notEqual(first.tracker, second.tracker);
    assert.equal(second.position, first.position + 1);
    assert.equal(poll.signed(), 2);
    poll.advance(200);
    await poll.finish(after);
    await poll.stop();
    const closed = await poll.open();
    await assert.rejects(
      closed.voter.cast(await closed.voter.head(), Buffer.of(0)),
      /recording-frozen/,
    );
    // Exact retries still return the original accepted receipt after close.
    assert.deepEqual(await closed.voter.cast(tip, poll.second), second);
  } finally {
    await poll.stop();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(
  "Two signed admissions survived restart, counted at close, and matched their final receipts.",
);
