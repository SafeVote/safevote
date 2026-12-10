// A committed close survives loss of both the process state and its signing
// callbacks. Two SQLite connections may race for a single remaining suffix.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setupTestElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";

const dir = mkdtempSync(join(tmpdir(), "sv2-final-"));
const path = join(dir, "election.db");
function retired(): never {
  throw Error("unexpected-signer");
}
const offline = { voting: retired, canvass: retired, count: retired, witness: retired };
try {
  const { pins, history, operators } = await setupTestElection();
  const first = await openRecordingStore(path, pins, history);
  const head = await first.head();
  try {
    await assert.rejects(
      first.finalize(head, { ...operators, count: retired }, "rehearsal"),
      /unexpected-signer/,
    );
  } finally {
    first.close();
  }
  const a = await openRecordingStore(path, pins);
  const b = await openRecordingStore(path, pins);
  const resume = { ...operators, voting: retired, canvass: retired };
  const [result, other] = await Promise.all([
    a.finalize(head, resume, "rehearsal"),
    b.finalize(head, resume, "rehearsal"),
  ]).finally(() => {
    a.close();
    b.close();
  });
  assert.deepEqual(result, other);
  const reader = await openRecordingStore(path, pins);
  try {
    assert.deepEqual(await reader.finalize(head, offline, "rehearsal"), result);
    await assert.rejects(reader.finalize(head, offline, retired), /journal-conflict/);
    const db = new DatabaseSync(path);
    try {
      assert.equal(
        db.prepare("UPDATE journal SET response=x'00' WHERE stage='count-witness'").run().changes,
        1,
      );
    } finally {
      db.close();
    }
    await assert.rejects(
      reader.finalize(head, offline, "rehearsal"),
      (e: unknown) => e instanceof Error && e.message !== "unexpected-signer",
    );
  } finally {
    reader.close();
  }
  console.log(
    "SQLite resumed the signed close, reconciled concurrent counts and refused changed evidence.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
