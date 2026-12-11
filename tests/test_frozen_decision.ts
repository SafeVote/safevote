// The supervisor reopens the original decision and signer checkpoint on retry.
import assert from "node:assert/strict";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import { openFrozenDecision } from "../remote/format2/frozen-decision.ts";
import { frozenSigner, promotionAnchors } from "../remote/format2/frozen-signer.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-frozen-decision-"));
const chosen = "ab".repeat(32);
const rival = "cd".repeat(32);
const mismatch = { message: "custody-mismatch" };

function decision() {
  const path = join(dir, "decision");
  const first = openFrozenDecision(path, true);
  const second = openFrozenDecision(path);
  try {
    assert.throws(() => openFrozenDecision(path, true), { code: "EEXIST" });
    for (const bad of ["", chosen.slice(1), chosen.toUpperCase(), chosen + "0"])
      assert.throws(() => first.authorize(bad), mismatch);
    assert.equal(first.read(), null);
    assert.equal(second.read(), null);
    first.authorize(chosen);
    assert.throws(() => second.authorize(rival), mismatch);
    second.authorize(chosen);
    assert.equal(first.read(), chosen);
    assert.equal(second.read(), chosen);
  } finally {
    first.close();
    second.close();
  }

  const reopened = openFrozenDecision(path);
  const moved = path + ".saved";
  try {
    assert.equal(reopened.read(), chosen);
    reopened.authorize(chosen);
    assert.throws(() => reopened.authorize(rival), mismatch);
    renameSync(path, moved);
    assert.throws(() => reopened.read(), { code: "ENOENT" });
    assert.throws(() => openFrozenDecision(path), { code: "ENOENT" });
    openFrozenDecision(path, true).close();
    assert.throws(() => reopened.authorize(chosen), /count-signer-mismatch/);
  } finally {
    reopened.close();
  }

  const active = openFrozenDecision(moved);
  const db = new DatabaseSync(moved);
  try {
    for (const sql of ["UPDATE transfer SET evidence=upper(evidence)", "DELETE FROM transfer"]) {
      db.exec(sql);
      assert.throws(() => active.read(), mismatch);
      assert.throws(() => active.authorize(chosen), mismatch);
      assert.throws(() => openFrozenDecision(moved), mismatch);
    }
  } finally {
    db.close();
    active.close();
  }
}

function signer() {
  // Synthetic checkpoint contents isolate the gate CAS from election replay.
  const binding = {
    pins: { definition: chosen, election: rival },
    head: { size: 10, root: "11".repeat(32) },
    historyDigest: "22".repeat(32),
    reservationId: "33".repeat(32),
    closeId: "44".repeat(32),
    keyDigest: "55".repeat(32),
  };
  const checkpoint = openCountSignerCheckpoint(join(dir, "anchor"), true);
  const store = openCountSignerStore(join(dir, "signer"), checkpoint, binding, "alice");
  try {
    const ack = { request: chosen, count: 0, compacted: false };
    const pair = Buffer.from("00000001010000000102", "hex");
    store.atomic((s, save) => save({ ...s, ack, slots: [{ id: rival, pair }] }));
    store.atomic((s, save) => save({ ...s, ack: { ...ack, count: 1 } }));
    const anchor = checkpoint.snapshot();
    assert(anchor);
    const denied = { message: "count-signer-mismatch" };
    assert.throws(() => frozenSigner(store, rival).snapshot(), denied);
    const admin = frozenSigner(store, anchor.identity);
    const a = admin.snapshot();
    const changed = admin.snapshot();
    changed.state.slots[0]?.pair?.fill(3, 4, 5);
    assert.throws(() => admin.fence(changed), denied);
    const b = admin.fence(a);
    assert.throws(() => admin.fence(a), denied);
    const c = admin.acknowledgeFence(b);
    assert.throws(() => admin.acknowledgeFence(b), denied);
    assert.throws(() => admin.promote(c, "bob", () => false), denied);
    assert.deepEqual(admin.snapshot(), c);
    const d = admin.promote(c, "bob", () => undefined);
    assert.throws(() => admin.promote(c, "carol", () => undefined), denied);
    assert.deepEqual(admin.snapshot(), d);
    for (const state of [a, b, c, d])
      assert.deepEqual(promotionAnchors(state, "alice", "bob"), {
        before: c.anchor,
        after: d.anchor,
      });
  } finally {
    store.close();
    checkpoint.close();
  }
}
try {
  decision();
  signer();
  console.log(
    "Frozen decisions preserved the first authorization and signer changes required the exact prior checkpoint.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
