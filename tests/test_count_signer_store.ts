// Reopen the original four-field signer format against a separately seeded
// checkpoint. A signature alone says nothing about what the recorder observed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCountSigner } from "../remote/format2/count-signer.ts";
import { privateFile } from "../remote/format2/count-signer-checkpoint.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import { closeContext } from "../remote/format2/finalize.ts";
import { frame } from "../remote/format2/recording.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest();
const tally = definitionLines("tests/fixtures/tally.txt");
const raw = (i: number) => item(tally, i);
const pair = Buffer.concat([frame(raw(103)), frame(raw(104))]);
const limits = { depth: 16, size: 1 << 20 };
const decoded = decode(limits, raw(104));
assert(decoded.ok && Array.isArray(decoded.value));
const body: readonly Value[] = decoded.value;
// Keep the original signed row intact. The local prepare-record command
// checks a new request using the rehearsal profile's empty fingerprint list.
function unsigned(fields: readonly Value[]) {
  const encoded = encode(limits, fields);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}
const original = unsigned(body.slice(0, -1));
const statement = unsigned([...body.slice(0, -2), []]);
const publicKey = Buffer.alloc(2097, 1);
const binding = {
  pins: { definition: raw(1).toString("hex"), election: raw(2).toString("hex") },
  head: { size: 11, root: "22".repeat(32) },
  historyDigest: "33".repeat(32),
  reservationId: "44".repeat(32),
  closeId: "55".repeat(32),
  keyDigest: hash(publicKey).toString("hex"),
};
function batch(message: Buffer, key?: string) {
  return Buffer.concat([
    closeContext(binding.pins, binding.head, "rehearsal", key),
    frame(Buffer.from("counts")),
    frame(frame(message)),
  ]);
}
const legacy = batch(original);
const request = batch(statement, binding.keyDigest);
const id = createHash("sha256")
  .update("SafeVote/test-count-signer/1\0")
  .update(hash(legacy))
  .update(Buffer.alloc(4))
  .update(hash(Buffer.alloc(0)))
  .update(hash(original))
  .digest("hex");

function seed(path: string, checkpointPath: string, last: number) {
  const schema = `CREATE TABLE signer(
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL, binding TEXT NOT NULL,
  revision INTEGER NOT NULL, metadata TEXT NOT NULL, pairs BLOB NOT NULL
) STRICT`;
  const { db } = privateFile(path, true, 0x53564b53, schema);
  const checkpoint = openCountSignerCheckpoint(checkpointPath, true);
  try {
    const identity = "aa".repeat(32);
    const context = JSON.stringify(binding);
    for (let revision = 0; revision <= last; revision++) {
      const slots = revision === 0 ? [] : [[id, revision === 1 ? null : pair.length]];
      const metadata = JSON.stringify(["alice", 0, "active", slots]);
      const pairs = revision === 2 ? pair : Buffer.alloc(0);
      const digest = createHash("sha256")
        .update("SafeVote/count-signer/v1\0")
        .update(JSON.stringify([identity, context, revision, metadata]))
        .update(pairs)
        .digest("hex");
      checkpoint.change(checkpoint.snapshot(), { identity, revision, digest });
      db.prepare("INSERT OR REPLACE INTO signer VALUES(1,?,?,?,?,?)").run(
        identity,
        context,
        revision,
        metadata,
        pairs,
      );
    }
  } finally {
    db.close();
    checkpoint.close();
  }
}

const floor = { request: hash(request).toString("hex"), count: 0, compacted: false };
const mismatch = { message: "count-signer-mismatch" };
const forbidden = () => assert.fail("legacy store reached key or released a winner");
const policy = Object.assign(() => undefined, {
  approve: () => Promise.resolve(),
  observe: () => undefined,
  verifyPair: forbidden,
});
const dir = mkdtempSync(join(tmpdir(), "sv-legacy-signer-"));
try {
  for (const revision of [0, 1, 2]) {
    const path = join(dir, "signer-" + revision);
    const anchor = join(dir, "checkpoint-" + revision);
    seed(path, anchor, revision);
    const backup = path + ".bak";
    copyFileSync(path, backup);
    const checkpoint = openCountSignerCheckpoint(anchor);
    const store = openCountSignerStore(path, checkpoint, binding);
    const signer = makeTestCountSigner(store, { publicKey, sign: forbidden }, policy, {
      authorizePromotion: () => undefined,
    });
    const observe = signer.observer("alice", 0);
    const empty = { binding, request, pairs: [], compacted: false };
    const before = checkpoint.snapshot();
    const initial = store.atomic((s) => s);
    assert.equal(initial.ack, revision ? "unknown" : null);
    assert.deepEqual(initial.slots, revision ? [{ id, pair: revision === 2 ? pair : null }] : []);
    await assert.rejects(observe({ ...empty, request: legacy }), mismatch);
    if (revision === 0) {
      await observe(empty);
      const upgraded = checkpoint.snapshot();
      assert.equal(upgraded?.revision, 1);
      await observe(empty);
      assert.deepEqual(checkpoint.snapshot(), upgraded);
    } else {
      await assert.rejects(observe(empty), mismatch);
      assert.throws(() => store.atomic((s, save) => save({ ...s, ack: floor })), mismatch);
      const sign = signer.writer("alice", 0);
      for (const [bytes, message] of [
        [legacy, original],
        [request, statement],
      ] as const) {
        await assert.rejects(
          sign({ binding, request: bytes, index: 0, prior: [], statement: message }),
          mismatch,
        );
      }
      // Even a fence write cannot resolve an unknown slot or replace its bytes.
      const changed = Buffer.from(pair);
      changed[changed.length - 1] = changed.readUInt8(changed.length - 1) ^ 1;
      assert.throws(
        () =>
          store.atomic((s, save) =>
            save({
              ...s,
              gate: "draining",
              slots: [{ id, pair: changed }],
            }),
          ),
        mismatch,
      );
      assert.deepEqual(checkpoint.snapshot(), before);
      signer.fence("alice", 0);
      if (revision === 1) {
        assert.throws(() => signer.acknowledgeFence("alice", 0), /count-signer-unresolved/);
      } else signer.acknowledgeFence("alice", 0);
      assert.throws(() => signer.promote("alice", 0, "bob"), mismatch);
    }
    store.close();
    checkpoint.close();
    const reopened = openCountSignerCheckpoint(anchor);
    assert.throws(() => openCountSignerStore(backup, reopened, binding), mismatch);
    const restored = openCountSignerStore(path, reopened, binding);
    assert.deepEqual(
      restored.atomic((s) => s),
      revision === 0
        ? {
            ...initial,
            ack: floor,
          }
        : { ...initial, gate: revision === 1 ? "draining" : "fenced" },
    );
    restored.close();
    reopened.close();
  }
  console.log(
    "Legacy count signer stores upgrade only when empty and preserve pending and retained slots across fencing.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
