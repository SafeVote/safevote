// Storage tests use opaque signature-sized bytes. The protocol tests exercise
// the real checkpoint keys and verify the signatures in Lean.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { openWitnessStore } from "../remote/format2/witness-store.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-witness-store-"));
const scope = "11".repeat(32);
const request = "22".repeat(32);
const other = "33".repeat(32);
const intake = Buffer.alloc(3405, 1);
const witness = Buffer.alloc(3405, 2);
const mismatch = { message: "witness-signer-mismatch" };
const unresolved = { message: "witness-signer-unresolved" };
function allowed() {}
function denied(): never {
  throw Error("fenced");
}

function ordered() {
  const path = join(dir, "ordered");
  const pin = path + ".checkpoint";
  const checkpoint = openCountSignerCheckpoint(pin, true);
  const second = openCountSignerCheckpoint(pin);
  assert.throws(() => openWitnessStore(path, checkpoint, scope), { code: "ENOENT" });
  assert.throws(() => openWitnessStore(path, checkpoint, "invalid", true), mismatch);
  for (const slots of [1, 2.5, 101, Number.NaN])
    assert.throws(() => openWitnessStore(path, checkpoint, scope, true, slots), mismatch);
  assert(!existsSync(path));
  const first = openWitnessStore(path, checkpoint, scope, true);
  const rival = openWitnessStore(path, second, scope);
  try {
    assert.equal(first.snapshot(), null);
    assert.equal(second.snapshot()?.revision, 0);
    assert.throws(() => first.grant(0, allowed), mismatch);
    for (const invalid of [-1, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() => first.begin(request, invalid), mismatch);
    assert.throws(() => first.begin("XX".repeat(32), 0), mismatch);
    assert.equal(first.snapshot(), null);
    const round = first.begin(request, 123);
    assert.deepEqual(round, {
      requestDigest: request,
      signedAt: 123,
      signatures: [],
      pending: false,
    });
    assert.deepEqual(rival.begin(request, 999), round);
    assert.throws(() => rival.begin(other, 123), mismatch);
    assert.throws(() => first.grant(1, allowed), mismatch);
    assert.throws(() => first.grant(0, denied), /fenced/);
    assert.throws(() => first.retain(0, intake), mismatch);
    assert.equal(second.snapshot()?.revision, 1);

    let checks = 0;
    first.grant(0, () => {
      assert.equal(second.snapshot()?.revision, ++checks);
    });
    assert.equal(checks, 2);
    assert.deepEqual(rival.snapshot(), { ...round, pending: true });
    assert.throws(() => rival.grant(0, allowed), unresolved);
    assert.throws(() => rival.retain(0, intake), mismatch);
    assert.throws(() => first.retain(1, witness), mismatch);
    for (const length of [0, 3404, 3406])
      assert.throws(() => first.retain(0, Buffer.alloc(length)), mismatch);
    const bytes = Buffer.from(intake);
    first.retain(0, bytes);
    bytes.fill(9);
    assert.throws(() => first.retain(0, witness), mismatch);
    assert.equal(second.snapshot()?.revision, 3);
    const one = { ...round, signatures: [intake] };
    assert.deepEqual(rival.snapshot(), one);
    rival.snapshot()?.signatures[0]?.fill(0);
    assert.deepEqual(first.snapshot(), one);
    assert.throws(() => rival.grant(1, allowed), mismatch);
    assert.throws(() => first.grant(0, allowed), mismatch);
  } finally {
    first.close();
    rival.close();
    second.close();
    checkpoint.close();
  }

  copyFileSync(path, path + ".before");
  const resumed = openCountSignerCheckpoint(pin);
  const store = openWitnessStore(path, resumed, scope);
  try {
    assert.throws(() => openWitnessStore(path, resumed, other), mismatch);
    assert.throws(() => openWitnessStore(path + ".new", resumed, scope, true), mismatch);
    assert(!existsSync(path + ".new"));
    const state = store.begin(request, 456);
    assert.equal(state.signedAt, 123);
    assert.deepEqual(state.signatures, [intake]);
    store.grant(1, allowed);
    assert.equal(resumed.snapshot()?.revision, 4);
    assert.deepEqual(store.snapshot(), { ...state, pending: true });
    store.retain(1, witness);
    const complete = { ...state, signatures: [intake, witness] };
    assert.equal(resumed.snapshot()?.revision, 5);
    assert.deepEqual(store.begin(request, 0), complete);
    assert.throws(() => store.grant(2, allowed), mismatch);
    assert.throws(() => store.retain(1, intake), mismatch);
    assert.throws(() => openWitnessStore(path + ".before", resumed, scope), mismatch);
  } finally {
    store.close();
    resumed.close();
  }
  const final = openCountSignerCheckpoint(pin);
  const replay = openWitnessStore(path, final, scope);
  try {
    assert.deepEqual(replay.begin(request, 888).signatures, [intake, witness]);
    const edit = new DatabaseSync(path);
    try {
      edit.prepare("UPDATE witness SET signatures=?").run(Buffer.concat([witness, intake]));
    } finally {
      edit.close();
    }
    assert.throws(() => replay.snapshot(), mismatch);
    assert.throws(() => openWitnessStore(path, final, scope), mismatch);
  } finally {
    replay.close();
    final.close();
  }
}

function unresolvedGrant() {
  const path = join(dir, "unresolved");
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  const store = openWitnessStore(path, checkpoint, scope, true);
  try {
    store.begin(request, 0);
    store.grant(0, allowed);
    store.retain(0, intake);
    // Fenced after the grant commits. No callback can be authorized now.
    assert.throws(
      () =>
        store.grant(1, () => {
          if (checkpoint.snapshot()?.revision === 4) denied();
        }),
      /fenced/,
    );
    assert.throws(() => store.retain(1, witness), mismatch);
  } finally {
    store.close();
  }
  const reopened = openWitnessStore(path, checkpoint, scope);
  try {
    assert.deepEqual(reopened.begin(request, 300), {
      requestDigest: request,
      signedAt: 0,
      signatures: [intake],
      pending: true,
    });
    assert.throws(() => reopened.grant(1, allowed), unresolved);
    assert.throws(() => reopened.retain(1, witness), mismatch);
    assert.equal(checkpoint.snapshot()?.revision, 4);
  } finally {
    reopened.close();
    checkpoint.close();
  }
}

function splitCommit(revision: number) {
  const path = join(dir, "split-" + revision);
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  const store = openWitnessStore(
    path,
    {
      snapshot: () => checkpoint.snapshot(),
      change(prior, next) {
        checkpoint.change(prior, next);
        if (next.revision === revision) throw Error("lost-ack");
      },
    },
    scope,
    true,
  );
  try {
    assert.throws(() => {
      store.begin(request, Number.MAX_SAFE_INTEGER);
      store.grant(0, allowed);
      store.retain(0, intake);
      store.grant(1, allowed);
      store.retain(1, witness);
    }, /lost-ack/);
    assert.equal(checkpoint.snapshot()?.revision, revision);
    assert.throws(() => store.snapshot(), mismatch);
    assert.throws(() => openWitnessStore(path, checkpoint, scope), mismatch);
  } finally {
    store.close();
    checkpoint.close();
  }
}

try {
  ordered();
  unresolvedGrant();
  for (let revision = 1; revision <= 5; revision++) splitCommit(revision);
  console.log(
    "Witness storage kept the original signing time and ordered signatures, refusing stale or unresolved grants.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
