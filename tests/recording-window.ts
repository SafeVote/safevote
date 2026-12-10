// Shared SQLite and PostgreSQL checks. Only the test harness sets the clock.
// Both stores must learn the window from the authenticated opening history.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { verifiedWindow, type Pins } from "../remote/format2/recording.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";
import { openRecordingStore, type RecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { readNote } from "./reference/log.ts";

type Open = (pins: Pins, initial?: Buffer) => Promise<RecordingStore>;

function unexpected(): never {
  throw Error("unexpected witness request");
}

async function manualBallot(open: Open) {
  const { pin, election, view } = amendedFixture();
  const { evidence, submission, changedEvidence } = draftFixture();
  const pins = { definition: pin, election };
  assert.equal(await verifiedWindow(pins, evidence), null);
  const store = await open(pins, evidence);
  try {
    const before = await store.head();
    const receipt = await store.record(before, submission, async (checkpoint) => {
      assert.deepEqual(checkpoint, readNote(view.rules.note).text);
      return view.rules.note;
    });
    assert.deepEqual(receipt.history, changedEvidence);
    await store.freeze(await store.head());
    assert.deepEqual(await store.record(before, submission, unexpected), receipt);
  } finally {
    store.close();
  }
}

export async function scheduledElection(): Promise<PublicElection> {
  const schedule = { opens: 100, closes: 200, publicUntil: 300, archiveUntil: 400 };
  const proposal = { ...freshTestProposal(), schedule };
  const authorities = createTestAuthorities();
  const roll = await openTestRoll(proposal, authorities);
  try {
    const election = await provisionTestElection(roll.keys, authorities, proposal);
    await roll.bind(election.pins.election);
    assert.deepEqual(await verifiedWindow(election.pins, election.history), {
      opens: 100,
      closes: 200,
    });
    return election;
  } finally {
    await roll.close();
  }
}

// Keep the cutoff observation here independent of the stale retry below.
async function pendingFreeze(open: Open, setTime: (now: number) => Promise<void>) {
  const { pins, history, reissue, replacement, operators } = await scheduledElection();
  const key = replacement.credential;
  await setTime(150);
  const store = await open(pins, history);
  const head = await store.head();
  try {
    // Both times are in the signed interval. New work must wait until the
    // clock catches up to the last observation, even after a refused freeze.
    await assert.rejects(store.freeze(head), /still-open/);
    await setTime(149);
    await assert.rejects(store.reissue(head, reissue, key, unexpected), /outside-window/);
    assert.equal(await store.resume(unexpected), undefined);
    await setTime(150);
    await assert.rejects(
      store.reissue(head, reissue, key, async () => {
        throw Error("signer-offline");
      }),
      /signer-offline/,
    );
    // This is the only request that sees the deadline before restart.
    await setTime(200);
    await assert.rejects(store.freeze(head), /recording-pending/);
  } finally {
    store.close();
  }

  await setTime(199);
  const reopened = await open(pins);
  try {
    const saved = await reopened.resume(async (note) => operators.witness(note));
    assert(saved && "handle" in saved);
    const tip = await reopened.head();
    assert.equal(tip.size, head.size + 1);
    assert.deepEqual(tip.history, saved.history);
    await assert.rejects(reopened.record(tip, Buffer.of(1), unexpected), /outside-window/);
    assert.equal(await reopened.resume(unexpected), undefined);
    await setTime(200);
    await reopened.freeze(tip);
  } finally {
    reopened.close();
  }
}

export async function checkWindow(
  open: Open,
  setTime: (now: number) => Promise<void>,
): Promise<PublicElection> {
  await manualBallot(open);
  await pendingFreeze(open, setTime);
  const election = await scheduledElection();
  const { pins, history, reissue, replacement, operators } = election;
  const key = replacement.credential;
  await setTime(99);
  const store = await open(pins, history);
  const initial = await store.head();
  try {
    await assert.rejects(store.reissue(initial, reissue, key, unexpected), /outside-window/);
    await assert.rejects(store.freeze(initial), /still-open/);
    assert.equal(await store.resume(unexpected), undefined);
    await setTime(100);
    await assert.rejects(
      store.reissue(initial, reissue, key, async () => {
        throw Error("signer-offline");
      }),
      /signer-offline/,
    );
    assert.deepEqual(await store.head(), initial);
  } finally {
    store.close();
  }

  // A reservation made at the inclusive opening survives process loss.
  // Even a stale attempt to finish it must persist the cutoff. Exact
  // completion and replay need no new reservation or clock sample.
  await setTime(200);
  const reopened = await open(pins);
  try {
    const stale = { ...initial, root: "00".repeat(32) };
    await assert.rejects(reopened.reissue(stale, reissue, key, unexpected), /stale-head/);
    await setTime(199);
    await assert.rejects(reopened.freeze(initial), /recording-pending/);
    await setTime(201);
    const saved = await reopened.resume(async (note) => operators.witness(note));
    assert(saved && "handle" in saved);
    assert.equal(saved.position, initial.size);
    const tip = await reopened.head();
    assert.deepEqual(tip.history, saved.history);
    assert.equal(tip.size, initial.size + 1);
    assert.deepEqual(await reopened.reissue(initial, reissue, key, unexpected), saved);
    await setTime(199);
    await assert.rejects(reopened.record(tip, Buffer.of(1), unexpected), /outside-window/);
    await setTime(201);
    await reopened.freeze(tip);
    assert.deepEqual(await reopened.reissue(initial, reissue, key, unexpected), saved);
    await assert.rejects(reopened.record(tip, Buffer.of(1), unexpected), /recording-frozen/);
  } finally {
    reopened.close();
  }
  return election;
}

async function sqliteCutoff(path: string, election: PublicElection) {
  const { pins, history, reissue, replacement } = election;
  // Dispatch succeeds, then the second lock observes the cutoff.
  let samples = 0;
  const store = await openRecordingStore(path, pins, history, () => (++samples === 1 ? 199 : 200));
  const head = await store.head();
  try {
    await assert.rejects(
      store.reissue(head, reissue, replacement.credential, unexpected),
      /outside-window/,
    );
    assert.equal(samples, 2);
    assert.equal(await store.resume(unexpected), undefined);
  } finally {
    store.close();
  }
  let now = 150;
  const reopened = await openRecordingStore(path, pins, undefined, () => now);
  try {
    await assert.rejects(
      reopened.reissue(head, reissue, replacement.credential, unexpected),
      /outside-window/,
    );
    await assert.rejects(reopened.freeze(head), /still-open/);
    now = 200;
    await reopened.freeze(head);
  } finally {
    reopened.close();
  }

  const damaged = new DatabaseSync(path);
  try {
    damaged.exec("ALTER TABLE election DROP COLUMN high");
  } finally {
    damaged.close();
  }
  await assert.rejects(openRecordingStore(path, pins), /no such column: high/);
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), "safevote-window-"));
  try {
    let now = 0;
    const election = await checkWindow(
      (pins, initial) => openRecordingStore(join(dir, pins.election), pins, initial, () => now),
      async (seconds) => {
        now = seconds;
      },
    );
    await sqliteCutoff(join(dir, "cutoff.sqlite"), election);
    console.log(
      "SQLite: scheduled admission, restart, clock rollback, pending drain and exact retries",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
