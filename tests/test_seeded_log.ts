// Run inside the fixed timed-intake vector so the SQLite writer receives the
// exact independently signed prefix, submission, and expected next checkpoint.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pins } from "../remote/format2/recording.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { readNote } from "./reference/log.ts";
import { checkpointOf, subjectOf } from "./timed-prefixes.ts";

export async function checkSeededRetry(
  pins: Pins,
  initial: Buffer,
  submission: Buffer,
  admitted: Buffer,
): Promise<void> {
  // SVA1 starts with a magic, three counts, and the framed SVD1.
  const note = checkpointOf(admitted.subarray(20, 20 + admitted.readUInt32BE(16)));
  const directory = mkdtempSync(join(tmpdir(), "safevote-seeded-log-"));
  const database = join(directory, "poll.db");
  try {
    const store = await openRecordingStore(database, pins, initial, () => 150);
    const recorded = await (async () => {
      try {
        const previous = await store.head();
        assert.equal(previous.size, 7);
        let witnessCalls = 0;
        const first = await store.record(previous, submission, async (text) => {
          witnessCalls++;
          assert.deepEqual(text, Buffer.from(readNote(note).text));
          return note;
        });
        assert.equal(witnessCalls, 1);
        assert.equal(first.position, 7);
        assert.equal(first.revision, 1);
        assert.equal(first.tracker, subjectOf(submission));
        assert.deepEqual(first.history, admitted);
        return { previous, first };
      } finally {
        store.close();
      }
    })();

    const reopened = await openRecordingStore(database, pins, undefined, () => 150);
    try {
      const again = await reopened.record(recorded.previous, submission, async () => {
        throw Error("retry requested a new checkpoint signature");
      });
      assert.deepEqual(again, recorded.first);
      assert.deepEqual(await reopened.head(), {
        size: 8,
        root: recorded.first.root,
        history: admitted,
      });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
