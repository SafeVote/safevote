// Replay the two writers of recording.qnt's concurrentRetryTest. Abstract
// signature IDs denote distinct valid note bytes over the same checkpoint.
// The fixture uses the same signatures in different permitted line orders.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { printNote, readNote } from "../../tests/reference/log.ts";
import { checkRecording, type Recording } from "../../remote/format2/recording.ts";
import { openRecordingStore, type RecordingStore } from "../../remote/format2/store.ts";
import { amendedFixture, frameAdmissions } from "../../tests/amended-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "../../tests/helpers.ts";

function trace(dir: string) {
  const specs = fileURLToPath(new URL("..", import.meta.url));
  const path = join(dir, "recording.itf.json");
  execFileSync(
    process.execPath,
    [
      join(specs, "node_modules/@informalsystems/quint/dist/src/cli.js"),
      "test",
      "recording.qnt",
      "--backend",
      "typescript",
      "--main",
      "recording",
      "--match",
      "^concurrentRetryTest$",
      "--out-itf",
      path,
    ],
    { cwd: specs, timeout: 30000 },
  );
  return itemsOf(fieldsOf(parse(readFileSync(path, "utf8")))["states"]).map((state) =>
    fieldsOf(fieldsOf(state)["s"]),
  );
}
const pairs = (map: unknown) => itemsOf(fieldsOf(map)["#map"]).map(itemsOf);
const members = (set: unknown) => itemsOf(fieldsOf(set)["#set"]);
function worker(value: unknown) {
  const id = fieldsOf(value)["#bigint"];
  assert(id === "1" || id === "2");
  return Number(id);
}
const candidate = { packet: "A", prior: [] };
function signer(value: unknown) {
  const receipt = fieldsOf(value);
  assert.deepEqual(receipt["candidate"], candidate);
  return worker(receipt["signature"]);
}

const { pin, election, view } = amendedFixture();
const pins = { definition: pin, election };
const { evidence, submission, changedEvidence } = draftFixture();
const { note } = view.rules;
const signed = readNote(note);
const alternate = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
assert(!note.equals(alternate));
const notes = [note, alternate];
const histories = [
  changedEvidence,
  frameAdmissions({
    ...view,
    rules: { ...view.rules, note: alternate },
  }),
];

const dir = mkdtempSync(join(tmpdir(), "sv2-trace-"));
const stores: RecordingStore[] = [];
const gates = notes.map(() => ({
  reached: Promise.withResolvers<void>(),
  reply: Promise.withResolvers<Buffer>(),
}));
const flights = new Map<number, Promise<Recording>>();
const responses = new Map<number, Recording>();
let observer: DatabaseSync | undefined;
try {
  const states = trace(dir);
  const path = join(dir, "store.sqlite");
  stores.push(await openRecordingStore(path, pins, evidence));
  stores.push(await openRecordingStore(path, pins));
  observer = new DatabaseSync(path, { readOnly: true });
  const slots = observer.prepare("SELECT position, payload AS ballot, note FROM slots");
  const heads = observer.prepare("SELECT history FROM history ORDER BY size");
  const prior = await item(stores, 0).head();
  const phase = new Map([
    [1, "Idle"],
    [2, "Idle"],
  ]);
  let winner: number | undefined;
  for (const [index, state] of states.entries()) {
    const jobs = pairs(state["workers"]);
    assert.equal(jobs.length, 2);
    let transitions = 0;
    for (const [key, job] of jobs) {
      const id = worker(key);
      const { tag, value } = fieldsOf(job);
      if (phase.get(id) === tag) continue;
      transitions++;
      const store = item(stores, id - 1);
      const gate = item(gates, id - 1);
      const offered = item(notes, id - 1);
      switch (tag) {
        case "Proposed":
          assert.deepEqual(value, candidate);
          assert((await store.head()).history.equals(evidence));
          break;
        case "Reserved": {
          // record combines proposal and reservation. Its witness call is
          // the first externally visible pause after the transaction.
          assert.deepEqual(value, candidate);
          const flight = store.record(prior, submission, async (text) => {
            assert(text.equals(signed.text));
            gate.reached.resolve();
            return gate.reply.promise;
          });
          flights.set(id, flight);
          await Promise.race([
            gate.reached.promise,
            flight.then(() => assert.fail("missing witness")),
          ]);
          break;
        }
        case "Verified": {
          // Check both proposed replies with real Lean while the store
          // calls wait. Release each to the store in the model's commit order.
          assert.equal(signer(value), id);
          const checked = await checkRecording(pins, evidence, submission, offered);
          assert(checked.history.equals(item(histories, id - 1)));
          break;
        }
        case "Sending": {
          const flight = flights.get(id);
          assert(flight);
          gate.reply.resolve(offered);
          const response = await flight;
          assert(response.history.equals(item(histories, signer(value) - 1)));
          responses.set(id, response);
          break;
        }
        case "Idle": {
          const released = members(state["released"]).map(signer);
          const reply = responses.get(id);
          assert(reply && released.length === 1);
          assert(reply.history.equals(item(histories, item(released, 0) - 1)));
          break;
        }
        default:
          assert.fail("unknown recording phase");
      }
      phase.set(id, textOf(tag));
    }
    assert.equal(transitions, index === 0 ? 0 : 1);
    // A separate connection sees only durable changes, including the
    // reservation before either witness is allowed to reply.
    const db = fieldsOf(state["db"]);
    const saved = pairs(db["saved"]);
    const pending = members(db["pending"]);
    const rows = slots.all();
    assert.equal(rows.length, pending.length + saved.length);
    assert.deepEqual(
      db["prefix"],
      saved.map(([packet]) => packet),
    );
    const history = heads.all();
    assert.equal(history.length, saved.length + 1);
    if (rows.length) {
      const row = item(rows, 0);
      assert.equal(row["position"], prior.size);
      const ballot = row["ballot"];
      assert(ballot instanceof Uint8Array && submission.equals(ballot));
      if (pending.length) {
        assert.deepEqual(pending, [candidate]);
        assert.equal(row["note"], null);
      } else {
        const [packet, record] = item(saved, 0);
        assert.equal(packet, "A");
        winner = signer(record);
        const stored = row["note"];
        assert(stored instanceof Uint8Array && item(notes, winner - 1).equals(stored));
        const next = item(history, 1)["history"];
        assert(next instanceof Uint8Array && item(histories, winner - 1).equals(next));
      }
    }
  }
  assert(winner && responses.size === 2);
  const retry = await item(stores, 1).record(prior, submission, async () =>
    assert.fail("re-signed"),
  );
  assert(retry.history.equals(item(histories, winner - 1)));
  assert.deepEqual(retry, responses.get(1));
  assert.deepEqual(retry, responses.get(2));
  console.log(
    "Replayed " +
      states.length +
      " recording states. Both workers and a stale-head retry returned the stored note.",
  );
} finally {
  for (const gate of gates) gate.reply.resolve(Buffer.alloc(0));
  await Promise.allSettled(flights.values());
  observer?.close();
  for (const store of stores) store.close();
  rmSync(dir, { recursive: true, force: true });
}
