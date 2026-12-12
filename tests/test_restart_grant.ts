// Only synthetic envelope bytes and public checkpoint identifiers enter these tests.
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  consumeDevice,
  createRestartGrant,
  createSigningCheckpoint,
  readDevice,
  readSigningCheckpoint,
  retainDevice,
  spendRestartGrant,
  spendSigningCheckpoint,
} from "../remote/format2/device-vault.ts";
import { killAtCommit } from "./recorder-crash.ts";

const script = fileURLToPath(import.meta.url);
const spent = /^Error: device-vault-spent$/;
const mismatch = /^Error: device-vault-mismatch$/;
const invalid = /^Error: invalid-device-vault$/;

function contender(folder: string, id: Buffer) {
  const child = fork(script, ["compete", folder, id.toString("hex")], {
    execArgv: [],
    timeout: 10_000,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const ready = Promise.withResolvers<void>();
  const result = new Promise<number | null>((done, reject) => {
    child.once("message", () => ready.resolve());
    child.once("error", (error) => {
      ready.reject(error);
      reject(error);
    });
    child.once("close", (exit) => {
      ready.reject(Error("contender stopped"));
      done(exit);
    });
  });
  return { child, ready: ready.promise, result };
}

async function rollback(root: string) {
  const voter = mkdtempSync(join(root, "voter-"));
  const unlock = mkdtempSync(join(root, "unlock-"));
  const custodian = mkdtempSync(join(root, "custodian-"));
  const restart = join(custodian, "restart-grant.sqlite");
  const id = createSigningCheckpoint(custodian);
  const other = Buffer.from(id);
  other.writeUInt8(other.readUInt8(0) ^ 1, 0);
  assert.throws(() => spendRestartGrant(custodian, id), invalid);
  assert.throws(() => createRestartGrant(custodian, other), mismatch);
  assert(!existsSync(restart));
  createRestartGrant(custodian, id);
  assert.equal(lstatSync(restart).mode & 0o777, 0o600);
  assert.throws(() => createRestartGrant(custodian, id), invalid);
  assert.throws(() => spendRestartGrant(custodian, other), mismatch);

  const envelope = Buffer.of(4, 7);
  retainDevice(voter, unlock, envelope);
  const localFiles = [join(voter, "device.sqlite"), join(unlock, "unlock-grant.sqlite")];
  localFiles.forEach((file, i) => copyFileSync(file, join(root, "before-" + i)));
  const contenders = [contender(custodian, id), contender(custodian, id)];
  try {
    await Promise.all(contenders.map((c) => c.ready));
    for (const { child } of contenders) child.send("go");
    const codes = await Promise.all(contenders.map((c) => c.result));
    assert(codes.includes(0) && codes.includes(2));
  } finally {
    for (const { child } of contenders) if (child.exitCode === null) child.kill();
  }
  assert.throws(() => spendRestartGrant(custodian, id), spent);
  assert.throws(() => createRestartGrant(custodian, id), invalid);
  assert.deepEqual(readSigningCheckpoint(custodian), id);

  // The winning opener still needs the final checkpoint to use the key.
  consumeDevice(voter, unlock, envelope);
  spendSigningCheckpoint(custodian, id);
  localFiles.forEach((file, i) => copyFileSync(join(root, "before-" + i), file));
  assert.deepEqual(readDevice(voter, unlock), envelope);
  assert.throws(() => spendRestartGrant(custodian, id), spent);
  assert.throws(() => spendSigningCheckpoint(custodian, id), spent);
  assert.throws(() => createRestartGrant(custodian, id), spent);
}

function crash(root: string, phase: "before" | "after") {
  const folder = mkdtempSync(join(root, "crash-"));
  const id = createSigningCheckpoint(folder);
  createRestartGrant(folder, id);
  const probe = spawnSync(process.execPath, [script, phase, folder, id.toString("hex")], {
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.ifError(probe.error);
  assert.equal(probe.signal, "SIGKILL", probe.stderr);
  assert.equal(probe.stdout, phase);
  if (phase === "before") spendRestartGrant(folder, id);
  assert.throws(() => spendRestartGrant(folder, id), spent);
  assert.deepEqual(readSigningCheckpoint(folder), id);
}

const [action, folder, hex] = process.argv.slice(2);
if (action === "compete" && folder && hex) {
  process.once("message", () => {
    try {
      spendRestartGrant(folder, Buffer.from(hex, "hex"));
    } catch (error) {
      assert.match(String(error), spent);
      process.exitCode = 2;
    }
    process.disconnect();
  });
  process.send?.("ready");
} else if ((action === "before" || action === "after") && folder && hex) {
  killAtCommit(action, (db) => {
    if (db.prepare("SELECT identifier FROM vault WHERE id=1").get()?.["identifier"] !== null)
      return undefined;
    assert.equal(db.prepare("PRAGMA synchronous").get()?.["synchronous"], 2);
    return action;
  });
  spendRestartGrant(folder, Buffer.from(hex, "hex"));
  assert.fail("restart spend survived termination");
} else {
  const root = mkdtempSync(join(tmpdir(), "sv-restart-grant-"));
  try {
    await rollback(root);
    crash(root, "before");
    crash(root, "after");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  console.log(
    "One pre-signing restart claim survived competing opens, local rollback and interrupted commits.",
  );
}
