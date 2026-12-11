// Exercise the local provisioning authority with the real witness store.
// Opaque signature-sized values isolate storage from Lean verification.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  openSignerProvisioning,
  type ProvisioningBinding,
  type ProvisioningUse,
} from "../remote/format2/signer-provisioning.ts";
import { openWitnessStore } from "../remote/format2/witness-store.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-provisioning-"));
const request = "ab".repeat(32);
const mismatch = { message: "provisioning-mismatch" };
const missing = { code: "ENOENT" };

function fixture(name: string) {
  const path = join(dir, name);
  const binding: ProvisioningBinding = {
    role: "close-witness",
    scopeDigest: "12".repeat(32),
    signerPath: path + ".signer",
    checkpointPath: path + ".checkpoint",
  };
  const live = { active: true, requested: false };
  function authorize(use: ProvisioningUse) {
    if (!live.active) throw Error("wrong-writer");
    if (use === "admit" && !live.requested) throw Error("missing-request");
    if (use === "provision" && live.requested) throw Error("already-requested");
  }
  const open = (create = false) => openSignerProvisioning(path, binding, authorize, create);
  return { path, binding, live, open, authorize };
}

function registration() {
  const { path, binding, live, open, authorize } = fixture("registration");
  const { signerPath, checkpointPath } = binding;
  live.requested = true;
  assert.throws(() => open(true), /already-requested/);
  assert(!existsSync(path));
  live.requested = false;
  const plan = open(true);
  const first = plan.snapshot();
  assert.equal(first.phase, "planned");
  assert.throws(() => open(true), { code: "EEXIST" });
  assert.throws(() => plan.confirmEmpty(), missing);
  plan.createCheckpoint();
  plan.close();

  // A different empty database at the approved location has no authority.
  const other = fixture("foreign");
  const foreign = other.open(true);
  foreign.createCheckpoint();
  assert.notEqual(first.custodian, foreign.snapshot().custodian);
  foreign.close();
  renameSync(checkpointPath, checkpointPath + ".original");
  copyFileSync(other.binding.checkpointPath, checkpointPath);
  const resumed = open();
  try {
    assert.throws(() => resumed.confirmEmpty(), mismatch);
    assert.deepEqual(resumed.snapshot(), first);
    renameSync(checkpointPath + ".original", checkpointPath);
    assert.throws(() => resumed.openCheckpoint(true), mismatch);
    resumed.confirmEmpty();
    assert.equal(resumed.snapshot().phase, "unused");
    assert.throws(() => resumed.confirmEmpty(), mismatch);
    assert.throws(() => resumed.openCheckpoint(), mismatch);
    for (const changed of [
      { role: "count-witness" as const },
      { scopeDigest: request },
      { signerPath: path + ".other" },
      { checkpointPath: other.binding.checkpointPath },
    ])
      assert.throws(
        () => openSignerProvisioning(path, { ...binding, ...changed }, authorize),
        mismatch,
      );

    live.requested = true;
    assert.throws(() => resumed.openCheckpoint(true), /already-requested/);
    live.requested = false;
    const stale = resumed.openCheckpoint(true);
    live.active = false;
    assert.throws(
      () => openWitnessStore(signerPath, stale, binding.scopeDigest, true),
      /wrong-writer/,
    );
    assert(!existsSync(signerPath));
    stale.close();
    live.active = true;
    rmSync(checkpointPath);
    assert.throws(() => resumed.createCheckpoint(), mismatch);
    assert.throws(() => resumed.openCheckpoint(true), missing);
    assert(!existsSync(checkpointPath));
  } finally {
    resumed.close();
  }
}

function restore() {
  const { binding, live, open } = fixture("restore");
  const { checkpointPath, signerPath, scopeDigest } = binding;
  const owner = open(true);
  owner.createCheckpoint();
  owner.confirmEmpty();
  const port = owner.openCheckpoint(true);
  assert.throws(() => port.publish(), mismatch);
  const store = openWitnessStore(signerPath, port, scopeDigest, true);
  try {
    const zero = port.snapshot();
    assert(zero && zero.revision === 0);
    assert.deepEqual(owner.snapshot().anchor, zero);
    assert.throws(() => port.admit(), mismatch);
    live.active = false;
    assert.throws(() => port.publish(), /wrong-writer/);
    live.active = true;
    port.publish();
    assert.throws(() => port.admit(), /missing-request/);
    assert.throws(() => store.begin(request, 123), /missing-request/);
    assert.deepEqual(port.snapshot(), zero);
    for (const file of [signerPath, checkpointPath]) copyFileSync(file, file + ".old");
    live.requested = true;
    port.admit();
    store.begin(request, 123);
    store.grant(0, () => port.admit());
    store.retain(0, Buffer.alloc(3405, 1));
    store.grant(1, () => port.admit());
    store.retain(1, Buffer.alloc(3405, 2));
  } finally {
    store.close();
    port.close();
    owner.close();
  }

  const resumed = open();
  const trusted = resumed.snapshot();
  assert.equal(trusted.anchor?.revision, 5);
  const pin = resumed.openCheckpoint();
  const replay = openWitnessStore(signerPath, pin, scopeDigest);
  try {
    assert.throws(() => pin.admit(), mismatch);
    pin.publish();
    pin.admit();
    assert.equal(replay.begin(request, 456).signedAt, 123);
  } finally {
    replay.close();
    pin.close();
  }
  // The older *matching* pair passes the role store's normal local check.
  // The separately held decision still knows the more recent revision.
  for (const file of [signerPath, checkpointPath]) {
    copyFileSync(file + ".old", file);
    assert.throws(() => resumed.openCheckpoint(), mismatch);
  }
  assert.deepEqual(resumed.snapshot(), trusted);
  resumed.close();
  const restarted = open();
  assert.throws(() => restarted.openCheckpoint(), mismatch);
  restarted.close();
}

function fenceDuringGrant() {
  const { binding, live, open } = fixture("fence");
  const owner = open(true);
  owner.createCheckpoint();
  owner.confirmEmpty();
  const pin = owner.openCheckpoint(true);
  const store = openWitnessStore(binding.signerPath, pin, binding.scopeDigest, true);
  const supervisor = open();
  try {
    pin.publish();
    live.requested = true;
    store.begin(request, 123);
    store.grant(0, () => pin.admit());
    const pending = pin.snapshot();
    assert(pending && pending.revision === 2);
    const rival = supervisor.openCheckpoint();
    rival.publish();
    assert.throws(() => rival.change(pending, { ...pending, revision: 3 }), mismatch);
    rival.close();
    supervisor.fence();
    assert.throws(() => pin.publish(), mismatch);
    assert.throws(() => pin.admit(), mismatch);
    // The owner can save an already issued result, never release it or
    // advance to another key after withdrawal.
    store.retain(0, Buffer.alloc(3405, 1));
    assert.equal(supervisor.snapshot().anchor?.revision, 3);
    assert.throws(() => pin.admit(), mismatch);
    assert.throws(() => store.grant(1, () => undefined), mismatch);
    assert.equal(pin.snapshot()?.revision, 3);
  } finally {
    supervisor.close();
    store.close();
    pin.close();
    owner.close();
  }
  const fenced = open();
  assert(fenced.snapshot().fenced);
  assert.throws(() => fenced.openCheckpoint(), mismatch);
  fenced.close();
}

function wrongRole() {
  const { path, binding, authorize } = fixture("wrong-role");
  const owner = openSignerProvisioning(path, { ...binding, role: "voting" }, authorize, true);
  owner.createCheckpoint();
  owner.confirmEmpty();
  const pin = owner.openCheckpoint(true);
  try {
    assert.throws(
      () => openWitnessStore(binding.signerPath, pin, binding.scopeDigest, true),
      mismatch,
    );
    assert.equal(owner.snapshot().phase, "unused");
    assert.throws(() => owner.openCheckpoint(true), mismatch); // Existing shell blocks setup.
  } finally {
    pin.close();
    owner.close();
  }
}

function corruption() {
  const { path, open } = fixture("damaged");
  const owner = open(true);
  owner.createCheckpoint();
  owner.confirmEmpty();
  owner.fence();
  owner.close();
  renameSync(path, path + ".original");
  assert.throws(() => open(), missing);
  assert.throws(() => open(true), mismatch);
  assert(!existsSync(path));
  renameSync(path + ".original", path);
  const db = new DatabaseSync(path);
  db.exec("UPDATE provisioning SET fenced=0");
  db.close();
  assert.throws(() => open(), mismatch);
}

try {
  registration();
  restore();
  fenceDuringGrant();
  wrongRole();
  corruption();
  console.log(
    "Signer provisioning: original empty checkpoint, exact pair, restored state, fence and lost authority checked.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
