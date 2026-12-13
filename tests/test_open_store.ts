// Exercise the same ballot reservation and restart through each real backend.
// The optional argument is the disposable PostgreSQL socket from test-postgres.sh.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import type { OpenRecordingStore, Witness } from "../remote/format2/coordinator.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import {
  frame,
  proposeOpenRecording,
  verifyOpenHead,
  type Pins,
} from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { openRecordingStore, openTallyStore } from "../remote/format2/store.ts";
import { openVoter } from "../scripts/dev/open-voter.ts";
import { openRowFields } from "./open-close-history.ts";
import { cbor, sha } from "./results-export-fixture.ts";

type Open = (name: string, pins: Pins, initial?: Buffer) => Promise<OpenRecordingStore>;

async function election(open: boolean) {
  const authorities = createTestAuthorities();
  const proposal = freshTestProposal();
  const pending = await prepareTestRoll(
    open ? { ...proposal, tally: "open" } : proposal,
    authorities,
  );
  const roll = await pending.enroll(pending.scope, () => true);
  try {
    const e = await provisionTestElection(roll.keys, authorities, pending.proposal);
    await roll.bind(e.pins.election);
    return { ...e, roll };
  } catch (error) {
    await roll.close();
    throw error;
  }
}

// Keep the frozen unsigned ballot and encrypted parts. Only the signature and
// its enclosing body digest change when the same device signs the statement again.
function replaceSignature(packet: Buffer, signature: Buffer): Buffer {
  assert.equal(packet.toString("ascii", 0, 4), "SVB1");
  const entryEnd = 8 + packet.readUInt32BE(4);
  const bodyEnd = entryEnd + 4 + packet.readUInt32BE(entryEnd);
  const entry = openRowFields(packet.subarray(8, entryEnd));
  const body = openRowFields(packet.subarray(entryEnd + 4, bodyEnd));
  const signed = cbor(body.with(6, signature));
  const revised = Buffer.concat([
    Buffer.from("SVB1"),
    frame(cbor(entry.with(4, sha(signed)))),
    frame(signed),
    packet.subarray(bodyEnd),
  ]);
  assert.notDeepEqual(revised, packet);
  return revised;
}

const unexpected: Witness = async () => {
  throw Error("unexpected-witness");
};

async function exercise(open: Open, ordinary: Open) {
  const e = await election(true);
  const { pins, history, primary, roll } = e;
  let store: OpenRecordingStore | undefined;
  let statement: Buffer | undefined;
  try {
    const { packet, tracker } = await openVoter(pins, history, primary, 1, async (message) => {
      statement = Buffer.from(message);
      return roll.primary.sign(message);
    });
    assert(statement);
    const resigned = replaceSignature(packet, await roll.primary.sign(statement));
    const rival = await openVoter(pins, history, primary, 2, (m) => roll.primary.sign(m));
    assert.notEqual(rival.tracker, tracker);
    const original = await proposeOpenRecording(pins, history, packet);
    const alternative = await proposeOpenRecording(pins, history, resigned);
    assert.equal(alternative.tracker, original.tracker);
    assert.notDeepEqual(alternative.checkpoint, original.checkpoint);
    store = await open("open", pins, history);
    assert.deepEqual(Object.keys(store).toSorted(), [
      "close",
      "freeze",
      "head",
      "record",
      "resume",
      "state",
    ]);
    const head = await verifyOpenHead(pins, history);
    assert.deepEqual(await store.head(), { ...head, history });
    assert.equal(await store.resume(unexpected), undefined);

    let attempts = 0;
    await assert.rejects(
      store.record(head, packet, async (text) => {
        attempts++;
        assert.deepEqual(text, original.checkpoint);
        throw Error("witness-interrupted-before-signing");
      }),
      { message: "witness-interrupted-before-signing" },
    );
    assert.equal(attempts, 1);
    await assert.rejects(store.freeze(head), { message: "recording-pending" });
    await assert.rejects(store.record(head, rival.packet, unexpected), {
      message: "recording-pending",
    });
    store.close();
    store = undefined;

    await assert.rejects(ordinary("open", pins), { message: "class.unsupported" });
    await assert.rejects(open("open", { ...pins, election: pins.definition }), {
      message: "wrong-election",
    });
    await assert.rejects(open("open", { ...pins, definition: pins.election }), {
      message: "wrong-election",
    });
    store = await open("open", pins);
    assert.deepEqual(await store.state(), { ...head, history, frozen: false });
    let signatures = 0;
    const saved = await store.resume(async (text) => {
      assert.deepEqual(text, original.checkpoint);
      signatures++;
      return e.operators.witness(text);
    });
    assert(saved && "tracker" in saved);
    assert.equal(signatures, 1);
    assert.equal(saved.tracker, tracker);
    assert.equal(saved.position, head.size);
    assert.equal(saved.revision, 1);
    const next = await verifyOpenHead(pins, saved.history);
    assert.deepEqual(next, { size: head.size + 1, root: saved.root });
    assert.deepEqual(await store.record(head, packet, unexpected), saved);
    assert.equal(await store.resume(unexpected), undefined);
    await assert.rejects(store.record(head, rival.packet, unexpected), { message: "stale-head" });
    const second = await openVoter(pins, saved.history, e.second, 1, (m) => roll.second.sign(m));
    const later = await store.record(next, second.packet, async (text) =>
      e.operators.witness(text),
    );
    assert.equal(later.position, next.size);
    assert.equal(later.tracker, second.tracker);
    const final = await verifyOpenHead(pins, later.history);
    assert.equal(final.size, head.size + 2);
    // The current history includes another voter's ballot after the receipt being recovered.
    assert.deepEqual(await store.record(head, resigned, unexpected), saved);
    assert.deepEqual(await store.freeze(final), { ...final, history: later.history });
    store.close();
    store = undefined;
    store = await open("open", pins);
    assert.deepEqual(await store.state(), { ...final, history: later.history, frozen: true });
    assert.deepEqual(await store.record(head, packet, unexpected), saved);
    assert.deepEqual(await store.record(final, resigned, unexpected), saved);
    await assert.rejects(store.record(final, rival.packet, unexpected), {
      message: "recording-frozen",
    });
  } finally {
    store?.close();
    await roll.close();
  }
  const sum = await election(false);
  try {
    const sumStore = await ordinary("sum", sum.pins, sum.history);
    sumStore.close();
    await assert.rejects(open("sum", sum.pins), { message: "class.unsupported" });
  } finally {
    await sum.roll.close();
  }
}

if (process.argv[2]) {
  const { connect, install } = await import("../deploy/postgres/transfer-fixture.ts");
  const { openPostgresRecordingStore, openPostgresTallyStore } =
    await import("../deploy/postgres/format2.ts");
  const owner = connect("sv_owner");
  try {
    await install(owner, "sv_open_store");
  } finally {
    await owner.end();
  }
  const pool = connect("sv_open_store");
  try {
    await exercise(
      (_name, pins, initial) => openPostgresTallyStore(pool, pins, initial),
      (_name, pins, initial) => openPostgresRecordingStore(pool, pins, initial),
    );
  } finally {
    await pool.end();
  }
} else {
  const dir = await mkdtemp(join(tmpdir(), "safevote-open-store-"));
  try {
    await exercise(
      (name, pins, initial) => openTallyStore(join(dir, name + ".sqlite"), pins, initial),
      (name, pins, initial) => openRecordingStore(join(dir, name + ".sqlite"), pins, initial),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
console.log(
  "The open recorder resumed the reserved Yes ballot once, returned its original receipt on either signature, refused the rival ballot and preserved the freeze after reopening.",
);
