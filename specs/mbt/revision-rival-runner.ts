// A directed recording trace shared by SQLite and PostgreSQL. Two valid
// signed submissions compete for the same handle and revision. The only
// public status observation here is an admission report over witnessed bytes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Slot } from "../../remote/format2/persistence.ts";
import {
  checkRecording,
  frame,
  propose,
  verifyHead,
  type Pins,
} from "../../remote/format2/recording.ts";
import { frameAdmissions } from "../../tests/amended-fixture.ts";
import { parseDefinitionLines } from "../../tests/definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";
import { decode, type Value } from "../../tests/reference/cbor.ts";

export interface RevisionRivalDriver {
  readonly first: RecordingStore;
  readonly second: RecordingStore;
  reopen(): Promise<RecordingStore>;
  slots(): Promise<Slot[]>;
  close(): void | Promise<void>;
}

function array(raw: Buffer): readonly Value[] {
  const result = decode({ size: 1 << 20, depth: 16 }, raw);
  assert(result.ok && Array.isArray(result.value));
  return result.value as readonly Value[];
}

function fixture() {
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--revision-rivals"], {
      encoding: "utf8",
      maxBuffer: 2 << 20,
    }),
  );
  assert.equal(fields.length, 36);
  const raw = (i: number) => item(fields, i);
  const pins = { definition: raw(1).toString("hex"), election: raw(2).toString("hex") };
  const initial = frameAdmissions({
    rules: {
      locked: raw(0),
      head: raw(3),
      lock: raw(7),
      note: raw(35),
      prior: [],
      changes: [],
      entries: fields.slice(9, 18),
      ceremony: fields.slice(19, 25),
    },
    leaves: [[raw(4), raw(28)]],
    replacements: [[8, raw(26), raw(5)]],
    ballots: [[raw(27), raw(28), [raw(29)]]],
  });
  function tracker(i: number) {
    const bytes = item(array(raw(i)), 3);
    assert(bytes instanceof Uint8Array && bytes.length === 32);
    return Buffer.from(bytes).toString("hex");
  }
  function sibling(entry: number, body: number, part: number, note: number) {
    const submission = Buffer.concat([
      Buffer.from("SVB1"),
      frame(raw(entry)),
      frame(raw(body)),
      frame(raw(5)),
      Buffer.from([0, 0, 0, 1]),
      frame(raw(part)),
    ]);
    return { submission, note: raw(note), tracker: tracker(entry) };
  }
  return {
    pins,
    initial,
    oldTracker: tracker(16),
    a: sibling(18, 8, 25, 6),
    b: sibling(32, 33, 34, 31),
  };
}

function visible(pins: Pins, head: { size: number; root: string; history: Buffer }) {
  const reply = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-admissions", "test", pins.definition, pins.election],
    head.history,
    65536,
  );
  if (reply.error) throw reply.error;
  assert.equal(reply.status, 0, reply.stdout.toString());
  const report = fieldsOf(parse(reply.stdout.toString()));
  assert.equal(report["size"], head.size);
  assert.equal(report["root"], head.root);
  assert.equal(report["registrations"], 1);
  assert.equal(report["replacements"], 1);
  return itemsOf(report["ballots"]).map((row) => {
    const fields = fieldsOf(row);
    return [fields["position"], fields["revision"], fields["tracker"]];
  });
}

function unexpected(): never {
  throw Error("unexpected witness");
}

export async function replayRevisionRival(
  backend: string,
  open: (pins: Pins, initial: Buffer) => Promise<RevisionRivalDriver>,
): Promise<void> {
  const { pins, initial, oldTracker, a, b } = fixture();
  const prior = { ...(await verifyHead(pins, initial)), history: initial };
  assert.equal(prior.size, 9);
  const prepared = await propose(pins, initial, a.submission);
  const [left, right] = await Promise.all(
    [a, b].map((s) => checkRecording(pins, initial, s.submission, s.note)),
  );
  assert(left && right);
  for (const [record, submission] of [
    [left, a],
    [right, b],
  ] as const) {
    assert.equal(record.revision, 2);
    assert.equal(record.position, 9);
    assert.equal(record.tracker, submission.tracker);
  }
  assert.equal(prepared.root, prior.root);
  assert.notEqual(left.root, right.root);
  assert.notEqual(left.tracker, right.tracker);
  const earlier = [[7, 1, oldTracker]];
  const withWinner = [...earlier, [9, 2, a.tracker]];
  const winnerHead = { size: 10, root: left.root, history: left.history };
  const driver = await open(pins, initial);
  const { first, second } = driver;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  async function slots(note: Buffer | null) {
    const rows = await driver.slots();
    assert.equal(rows.length, 1);
    const row = item(rows, 0);
    assert.equal(row.position, prior.size);
    assert(a.submission.equals(row.payload));
    assert.equal(row.credential.byteLength, 0);
    if (note === null) assert.equal(row.note, null);
    else assert(row.note && note.equals(row.note));
  }
  try {
    assert.deepEqual(await driver.slots(), []);
    assert.deepEqual(await second.head(), prior);
    assert.deepEqual(visible(pins, prior), earlier);
    const work = first.record(prior, a.submission, async (text) => {
      assert.deepEqual(text, prepared.checkpoint);
      assert.equal(++calls, 1);
      entered.resolve();
      await release.promise;
      return a.note;
    });
    try {
      await Promise.race([
        entered.promise,
        work.then(() => {
          throw Error("record returned before witness");
        }),
      ]);
      await slots(null);
      const pending = await second.head();
      assert.deepEqual(pending, prior);
      assert.deepEqual(visible(pins, pending), earlier);
      await assert.rejects(second.record(prior, b.submission, unexpected), {
        message: "recording-pending",
      });
    } finally {
      release.resolve();
      assert.deepEqual(await work, left);
    }
    await slots(a.note);
    assert.deepEqual(await second.head(), winnerHead);
    assert.deepEqual(visible(pins, winnerHead), withWinner);
    await assert.rejects(second.record(prior, b.submission, unexpected), { message: "stale-head" });
    await assert.rejects(second.record(winnerHead, b.submission, unexpected), {
      message: "ballot.revision",
    });
    const reopened = await driver.reopen();
    assert.deepEqual(await reopened.record(prior, a.submission, unexpected), left);
    assert.deepEqual(await reopened.state(), { ...winnerHead, frozen: false });
    assert.equal(await reopened.resume(unexpected), undefined);
    await slots(a.note);
    assert.equal(calls, 1);
    console.log(
      backend,
      "kept the first signed revision and returned its exact receipt after restart.",
    );
  } finally {
    await driver.close();
  }
}
