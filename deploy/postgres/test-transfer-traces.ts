// Replay writerTransfer's pendingSignerTest in deploy/test-postgres.sh.
// Pause both real writers outside their transactions at the witness port.
import assert from "node:assert/strict";
import { join } from "node:path";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { frame, proposeReissue } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import type { RecordingStore, Witness } from "../../remote/format2/coordinator.ts";
import { trace } from "../../specs/mbt/trace.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { fieldsOf, item, itemsOf } from "../../tests/helpers.ts";
import { printNote, readNote } from "../../tests/reference/log.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { transferWriter } from "./transfer.ts";
import {
  body,
  connect,
  install,
  key,
  pins,
  signed,
  socket,
  unexpected,
} from "./transfer-fixture.ts";

// A is East's ballot. B is a legitimate West replacement at the same head.
const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { view, prefixes } = amendedFixture(fields);
const opening = item(prefixes, 1);
const completed = item(prefixes, 2);
const [header, credential, parts] = item(view.ballots, 1);
const count = Buffer.alloc(4);
count.writeUInt32BE(parts.length);
const ballot = Buffer.concat([
  Buffer.from("SVB1"),
  frame(item(view.rules.entries, 9)),
  frame(header),
  frame(credential),
  count,
  ...parts.map((part) => frame(part)),
]);
// Distinct valid encodings let us tell which writer's note was stored.
const note = item(fields, 45);
const { text, lines } = readNote(note);
const alternate = Buffer.from(printNote({ text, lines: lines.toReversed() }));
assert(!alternate.equals(note));

const states = trace(socket, "writer-transfer", "writerTransfer", "pendingSignerTest");
const owner = connect("sv_owner");
const original = connect("sv_old");
const successor = connect("sv_new");
const prefix = await openPrefix(join(socket, "prefix.sqlite"), pins, opening);
const stores: RecordingStore[] = [];
const flights: Promise<unknown>[] = [];
const signing = new Set<string>();
const winner = { writer: "new", packet: "A" };
let index = 0;
let carried = "";

function history(bytes: Buffer) {
  if (bytes.equals(opening)) return [];
  assert(bytes.equals(completed), "expected the successor's signed history");
  return [winner];
}
const members = (set: unknown) => new Set(itemsOf(fieldsOf(set)["#set"]));
async function check(actor = "", moved = false, reply?: Buffer) {
  const state = item(states, index++);
  // Observe the actual rows without advancing the independent prefix.
  const { rows } = await owner.query<{ tenant: string; history: Buffer }>(
    "SELECT tenant,history FROM sv_format2.history ORDER BY size",
  );
  const first = item(rows, 0);
  const latest = item(rows, rows.length - 1);
  assert(first.history.equals(opening));
  assert(rows.every((row) => row.tenant === first.tenant));
  const committed = history(latest.history);
  assert.equal(rows.length, committed.length + 1);
  const slots = await owner.query<{
    tenant: string;
    position: number;
    payload: Buffer;
    credential: Buffer;
    note: Buffer | null;
  }>("SELECT tenant,position,payload,credential,note FROM sv_format2.slots");
  assert(slots.rows.length <= 1);
  const slot = slots.rows[0];
  if (slot) {
    assert.equal(slot.tenant, first.tenant);
    assert.equal(slot.position, 9);
    assert(slot.payload.equals(ballot) && !slot.credential.length);
    if (slot.note) assert(slot.note.equals(note));
  }
  assert.equal(committed.length, slot?.note ? 1 : 0);
  const pending = slot?.note === null ? "A" : "";
  if (moved) carried = pending;
  const delivered = new Set(reply ? history(reply) : []);
  assert.deepEqual(
    {
      owner: first.tenant.slice(3),
      history: committed,
      kept: history((await prefix.read()).history),
      pending,
      signing: new Set(Array.from(signing, (writer) => ({ writer, packet: "A" }))),
      boundary: [],
      carried,
      moved,
      actor,
      requested: reply ? "A" : "",
      reply: delivered,
      released: delivered,
    },
    {
      ...state,
      signing: members(state["signing"]),
      reply: members(state["reply"]),
      released: members(state["released"]),
    },
    "pendingSignerTest state " + (index - 1),
  );
}

function gate(writer: "old" | "new", signature: Buffer) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const witness: Witness = async (checkpoint) => {
    if (writer === "old") await check(writer); // reservation committed
    const result = await signed(signature)(checkpoint);
    signing.add(writer);
    entered.resolve();
    await release.promise;
    signing.delete(writer);
    return result;
  };
  return {
    witness,
    release: release.resolve,
    async wait(flight: Promise<unknown>) {
      flights.push(flight);
      await Promise.race([entered.promise, flight.then(() => assert.fail("missing witness"))]);
      await check(writer);
    },
  };
}
const old = gate("old", alternate);
const next = gate("new", note);
try {
  await install(owner, "sv_old", "sv_new");
  const source = await open(original, pins, opening);
  stores.push(source);
  const before = await source.head();
  assert.equal((await proposeReissue(pins, opening, body, key)).position, before.size);
  await check();
  const delayed = source.record(before, ballot, old.witness);
  await old.wait(delayed);
  assert.deepEqual(await transferWriter(owner, pins, "sv_old", "sv_new", prefix), {
    size: before.size,
    root: before.root,
  });
  await check("", true);
  const destination = await open(successor, pins);
  stores.push(destination);
  await assert.rejects(destination.reissue(before, body, key, unexpected), /recording-pending/);
  await check();
  const resumed = destination.resume(next.witness);
  await next.wait(resumed);
  old.release();
  await assert.rejects(delayed, /writer-retired/);
  await check();
  next.release();
  const receipt = await resumed;
  assert(receipt && "tracker" in receipt && receipt.history.equals(completed));
  await check("new");
  const guarded = withRetention(destination, pins, prefix);
  assert((await guarded.head()).history.equals(completed));
  await check("new");
  const retried = await guarded.record(before, ballot, unexpected);
  assert.deepEqual(retried, receipt);
  await check("new", false, retried.history);
  assert.equal(index, states.length);
  console.log(`Replayed ${index} pending writer transfer states on PostgreSQL.`);
} finally {
  old.release();
  next.release();
  await Promise.allSettled(flights);
  for (const store of stores) store.close();
  prefix.close();
  await Promise.all([owner.end(), original.end(), successor.end()]);
}
