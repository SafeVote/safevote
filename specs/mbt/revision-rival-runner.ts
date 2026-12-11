// Directed recording traces shared by SQLite and PostgreSQL. Two valid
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

export function revisionInputs(publicKeys?: Buffer): Buffer[] {
  const flag = publicKeys ? "--guarded-revision-rivals" : "--revision-rivals";
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", flag], {
      input: publicKeys,
      encoding: "utf8",
      maxBuffer: 2 << 20,
    }),
  );
  assert.equal(fields.length, 36);
  return fields;
}

interface Candidate {
  submission: Buffer;
  tracker: string;
}

export function revisionPackets(
  fields: Buffer[],
  opening: Buffer,
): {
  pins: Pins;
  initial: Buffer;
  oldTracker: string;
  a: Candidate;
  b: Candidate;
} {
  const raw = (i: number) => item(fields, i);
  const pins = { definition: raw(1).toString("hex"), election: raw(2).toString("hex") };
  const initial = frameAdmissions({
    rules: {
      locked: raw(0),
      head: raw(3),
      lock: raw(7),
      note: opening,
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
  function sibling(entry: number, body: number, part: number) {
    const submission = Buffer.concat([
      Buffer.from("SVB1"),
      frame(raw(entry)),
      frame(raw(body)),
      frame(raw(5)),
      Buffer.from([0, 0, 0, 1]),
      frame(raw(part)),
    ]);
    return { submission, tracker: tracker(entry) };
  }
  return {
    pins,
    initial,
    oldTracker: tracker(16),
    a: sibling(18, 8, 25),
    b: sibling(32, 33, 34),
  };
}

export function visible(
  pins: Pins,
  head: { size: number; root: string; history: Buffer },
): unknown[][] {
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

const schedules = ["held", "resumed", "interrupted"] as const;
type Schedule = (typeof schedules)[number];
export const rivalCases: readonly { id: string; schedule: Schedule; winner: "a" | "b" }[] =
  schedules.flatMap((schedule) => [
    { id: `a_${schedule}`, schedule, winner: "a" as const },
    { id: `b_${schedule}`, schedule, winner: "b" as const },
  ]);

type Open = (pins: Pins, initial: Buffer, id: string) => Promise<RevisionRivalDriver>;

export async function replayRevisionRival(backend: string, open: Open): Promise<void> {
  const fields = revisionInputs();
  const { pins, initial, oldTracker, ...ballots } = revisionPackets(fields, item(fields, 35));
  const a = { ...ballots.a, note: item(fields, 6) };
  const b = { ...ballots.b, note: item(fields, 31) };
  const prior = { ...(await verifyHead(pins, initial)), history: initial };
  assert.equal(prior.size, 9);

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
  assert.notEqual(left.root, right.root);
  assert.notEqual(left.tracker, right.tracker);
  const options = {
    a: { ...a, checked: left, prepared: await propose(pins, initial, a.submission) },
    b: { ...b, checked: right, prepared: await propose(pins, initial, b.submission) },
  };
  for (const { id, schedule, winner } of rivalCases) {
    const chosen = options[winner];
    assert.equal(chosen.prepared.root, prior.root);
    const other = winner === "a" ? b : a;
    const driver = await open(pins, initial, id);
    try {
      await replay(driver, schedule, pins, prior, oldTracker, chosen, other.submission);
      console.log(backend, id, "kept one signed revision and replayed its exact receipt.");
    } finally {
      await driver.close();
    }
  }
}

async function replay(
  driver: RevisionRivalDriver,
  schedule: Schedule,
  pins: Pins,
  prior: Awaited<ReturnType<typeof verifyHead>> & { history: Buffer },
  oldTracker: string,
  chosen: Candidate & {
    note: Buffer;
    checked: Awaited<ReturnType<typeof checkRecording>>;
    prepared: Awaited<ReturnType<typeof propose>>;
  },
  rival: Buffer,
) {
  const { checked, prepared } = chosen;
  const earlier = [[7, 1, oldTracker]];
  const withWinner = [...earlier, [9, 2, chosen.tracker]];
  const winnerHead = { size: 10, root: checked.root, history: checked.history };
  const { first, second } = driver;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  async function slots(note: Buffer | null) {
    const rows = await driver.slots();
    assert.equal(rows.length, 1);
    const row = item(rows, 0);
    assert.equal(row.position, prior.size);
    assert(chosen.submission.equals(row.payload));
    assert.equal(row.credential.byteLength, 0);
    if (note === null) assert.equal(row.note, null);
    else assert(row.note && note.equals(row.note));
  }
  function recover(text: Buffer) {
    assert.deepEqual(text, prepared.checkpoint);
    assert.equal(++calls, 2);
    return Promise.resolve(chosen.note);
  }
  let observer = second;
  assert.deepEqual(await driver.slots(), []);
  assert.deepEqual(await second.head(), prior);
  assert.deepEqual(visible(pins, prior), earlier);
  const work = first.record(prior, chosen.submission, async (text) => {
    assert.deepEqual(text, prepared.checkpoint);
    assert.equal(++calls, 1);
    entered.resolve();
    await release.promise;
    if (schedule === "interrupted") throw Error("witness-interrupted");
    return chosen.note;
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
    await assert.rejects(second.record(prior, rival, unexpected), { message: "recording-pending" });
    if (schedule === "resumed") {
      // Finish on a second connection before the original response arrives.
      assert.deepEqual(await second.resume(recover), checked);
      await slots(chosen.note);
      assert.deepEqual(await second.head(), winnerHead);
    }
  } finally {
    release.resolve();
    if (schedule === "interrupted") {
      await assert.rejects(work, { message: "witness-interrupted" });
    } else {
      assert.deepEqual(await work, checked);
    }
  }
  if (schedule === "interrupted") {
    observer = await driver.reopen();
    await slots(null);
    assert.deepEqual(await observer.head(), prior);
    await assert.rejects(observer.record(prior, rival, unexpected), {
      message: "recording-pending",
    });
    assert.deepEqual(await observer.resume(recover), checked);
  }
  await slots(chosen.note);
  assert.deepEqual(await observer.head(), winnerHead);
  assert.deepEqual(visible(pins, winnerHead), withWinner);
  await assert.rejects(observer.record(prior, rival, unexpected), { message: "stale-head" });
  await assert.rejects(observer.record(winnerHead, rival, unexpected), {
    message: "ballot.revision",
  });
  const reopened = await driver.reopen();
  assert.deepEqual(await reopened.record(prior, chosen.submission, unexpected), checked);
  assert.deepEqual(await reopened.state(), { ...winnerHead, frozen: false });
  assert.equal(await reopened.resume(unexpected), undefined);
  await slots(chosen.note);
  assert.equal(calls, schedule === "held" ? 1 : 2);
}
