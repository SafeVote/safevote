// Run the selected native verifier on the same real signed admission history
// before and after replacing the release. Exercise fail-closed restoration.
import assert from "node:assert/strict";
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { installRelease, openRepairInstallations } from "../scripts/dev/repair-installation.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { fieldsOf, parse } from "./helpers.ts";
import { repairInstallation, removeRepairInstallations } from "./repair-installation.ts";

const folder = mkdtempSync(join(tmpdir(), "safevote-repair-install-"));
try {
  const fixture = amendedFixture();
  const pins = { definition: fixture.pin, election: fixture.election };
  const registry = join(folder, "releases");
  const pointer = join(registry, "current");
  const runtime = {
    verifier: fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url)),
    schema: fileURLToPath(new URL("../remote/format2/store.ts", import.meta.url)),
  };
  const install = await repairInstallation(folder, pins);
  assert.equal(install.inspect(), install.baseline);
  assert.equal(new Set([install.rollback, install.baseline, install.forward]).size, 3);
  const count = runPublicVerifier(
    runtime.verifier,
    ["verify-admissions", "test", pins.definition, pins.election],
    fixture.valid,
    1 << 20,
  );
  assert.equal(count.status, 0);
  assert.equal(fieldsOf(parse(count.stdout.toString()))["size"], 13);
  for (const [digest, limit] of [
    [install.rollback, 4],
    [install.forward, 12],
    [install.baseline, 8],
  ] as const) {
    install.activate(digest);
    const reopened = openRepairInstallations(registry, runtime);
    assert.equal(reopened.inspect(), digest);
    const active = reopened.selected();
    assert.deepEqual(active.pins, pins);
    assert.equal(active.maxActive, limit);
    assert.equal(dirname(active.verifier), join(registry, digest));
    const run = runPublicVerifier(
      active.verifier,
      ["verify-admissions", "test", active.pins.definition, active.pins.election],
      fixture.valid,
      1 << 20,
    );
    assert.equal(run.status, 0);
    assert.deepEqual(run.stdout, count.stdout);
  }
  const absent = "ff".repeat(32);
  assert.throws(() => installRelease(registry, absent, runtime, { pins, maxActive: 1 }));
  assert.throws(() => install.activate("../current"));
  assert.throws(() => install.activate(absent));
  assert.equal(lstatSync(join(registry, absent), { throwIfNoEntry: false }), undefined);
  assert.equal(readdirSync(registry).length, 4);

  // File replacement, non-private tree mode and runtime source drift are all
  // checked by the inspector before it releases a selected installation.
  const root = join(registry, install.rollback);
  const config = join(root, "config.json");
  const bytes = readFileSync(config);
  chmodSync(config, 0o600);
  writeFileSync(config, bytes.toString().replace('"maxActive":4', '"maxActive":5'));
  chmodSync(config, 0o400);
  assert.throws(() => install.activate(install.rollback));
  assert.equal(install.inspect(), install.baseline);
  chmodSync(config, 0o600);
  writeFileSync(config, bytes);
  chmodSync(config, 0o400);
  chmodSync(root, 0o700);
  assert.throws(() => install.activate(install.rollback));
  chmodSync(root, 0o500);
  install.activate(install.rollback);
  const changed = join(folder, "different-schema");
  writeFileSync(changed, "different");
  assert.throws(() => openRepairInstallations(registry, { ...runtime, schema: changed }).inspect());
  const persistent = await repairInstallation(folder, pins);
  assert.equal(persistent.inspect(), install.rollback);

  unlinkSync(pointer);
  symlinkSync(config, pointer);
  assert.throws(() => install.inspect());
  assert.throws(() => install.activate(install.forward));
  unlinkSync(pointer);
  await assert.rejects(repairInstallation(folder, pins));
} finally {
  removeRepairInstallations(folder);
  rmSync(folder, { recursive: true, force: true });
}
console.log(
  "Verified three installed releases, persisted repair selection, native admission replay and tamper refusals.",
);
