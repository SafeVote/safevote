// Only opaque synthetic bytes enter these storage tests.
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  consumeDevice,
  consumeVault,
  createVault,
  createSigningCheckpoint,
  readSigningCheckpoint,
  spendSigningCheckpoint,
  readDevice,
  readVault,
  retainDevice,
} from "../remote/format2/device-vault.ts";
import { killAtCommit } from "./recorder-crash.ts";

const envelope = Buffer.from([0, 17, 0, 254]);
const script = fileURLToPath(import.meta.url);
const invalid = /^Error: invalid-device-vault$/;
const spent = /^Error: device-vault-spent$/;

function lost(folder: string) {
  assert.throws(() => readVault(folder), spent);
  assert.throws(() => consumeVault(folder, envelope), spent);
  assert.throws(() => createVault(folder, envelope), invalid);
}

function race(folder: string) {
  const child = fork(script, ["race", folder], {
    execArgv: [],
    env: {},
    timeout: 10000,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const ready = Promise.withResolvers<void>();
  const closed = new Promise<number | null>((resolve) => {
    child.once("message", () => ready.resolve());
    child.once("error", ready.reject);
    child.once("close", (code) => {
      ready.reject(Error("contender stopped before reading"));
      resolve(code);
    });
  });
  return { child, ready: ready.promise, closed };
}

async function compete(folder: string) {
  createVault(folder, envelope);
  const contenders = [race(folder), race(folder)];
  try {
    await Promise.all(contenders.map((c) => c.ready));
    // Both processes already have an identical copy when released.
    for (const { child } of contenders) child.send("consume");
    const codes = await Promise.all(contenders.map((c) => c.closed));
    assert(codes.includes(0) && codes.includes(2));
    lost(folder);
  } finally {
    for (const { child } of contenders) if (child.exitCode === null) child.kill();
  }
}

// Hold the exclusive lock normally seen only during the winner's commit.
// The other process has read its own copy and must observe the spent marker
// even when it reopens the database during that lock.
async function duringCommit(folder: string) {
  createVault(folder, envelope);
  const db = new DatabaseSync(join(folder, "device.sqlite"));
  const contender = race(folder);
  try {
    await contender.ready;
    db.exec("BEGIN EXCLUSIVE; UPDATE vault SET envelope=NULL WHERE id=1");
    contender.child.send("consume");
    await delay(100);
    db.exec("COMMIT");
    assert.equal(await contender.closed, 2);
    lost(folder);
  } finally {
    db.close();
    if (contender.child.exitCode === null) contender.child.kill();
  }
}

function interrupted(folder: string, point: "before" | "after") {
  createVault(folder, envelope);
  const result = spawnSync(process.execPath, [script, point, folder], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, "SIGKILL", result.stderr);
  assert.equal(result.stdout, point);
  if (point === "before") {
    assert.deepEqual(readVault(folder), envelope);
    consumeVault(folder, envelope);
  }
  lost(folder);
}

function interruptedGrant(folder: string, unlock: string, point: "before" | "after") {
  retainDevice(folder, unlock, envelope);
  const path = join(unlock, "unlock-grant.sqlite");
  assert.equal(lstatSync(path).mode & 0o777, 0o600);
  function marker() {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db.prepare("SELECT hex(digest) AS value FROM vault WHERE id=1").get()?.["value"];
    } finally {
      db.close();
    }
  }
  assert.equal(marker(), hash("sha256", envelope).toUpperCase());
  const result = spawnSync(process.execPath, [script, point, folder, unlock], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, "SIGKILL", result.stderr);
  assert.equal(result.stdout, point);
  // Neither kill has reached the voter-side write. Only a crash before
  // the first COMMIT permits a new attempt with these two stores.
  assert.deepEqual(readVault(folder), envelope);
  if (point === "before") {
    assert.deepEqual(readDevice(folder, unlock), envelope);
    consumeDevice(folder, unlock, envelope);
    lost(folder);
  } else {
    assert.throws(() => readDevice(folder, unlock), spent);
    assert.throws(() => consumeDevice(folder, unlock, envelope), spent);
    assert.throws(() => retainDevice(folder, unlock, envelope), invalid);
    assert.deepEqual(readVault(folder), envelope);
  }
  assert.equal(marker(), "");
}

function interruptedCheckpoint(folder: string, point: "before" | "after") {
  const id = createSigningCheckpoint(folder);
  const another = Buffer.from(id);
  another[0] = another.readUInt8(0) ^ 1;
  assert.throws(() => spendSigningCheckpoint(folder, another), /device-vault-mismatch/);
  const result = spawnSync(process.execPath, [script, point, folder, "checkpoint"], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, "SIGKILL", result.stderr);
  assert.equal(result.stdout, point);
  if (point === "before") {
    assert.deepEqual(readSigningCheckpoint(folder), id);
    spendSigningCheckpoint(folder, id);
  }
  assert.throws(() => readSigningCheckpoint(folder), spent);
  assert.throws(() => spendSigningCheckpoint(folder, id), spent);
  assert.throws(() => createSigningCheckpoint(folder), invalid);
}

function boundaries(folder: string) {
  const path = join(folder, "device.sqlite");
  assert.throws(() => readVault(folder), invalid);
  assert.throws(() => consumeVault(folder, envelope), invalid);
  for (const length of [0, 16385]) {
    assert.throws(() => createVault(folder, Buffer.alloc(length)), invalid);
  }
  assert(!existsSync(path));
  const view = Buffer.alloc(16386, 99).subarray(1, 16385);
  const original = Buffer.from(view);
  createVault(folder, view);
  view.fill(0);
  assert.deepEqual(readdirSync(folder), ["device.sqlite"]);
  assert.equal(lstatSync(path).mode & 0o777, 0o600);
  assert.throws(() => createVault(folder, envelope), invalid);
  readVault(folder).fill(0);
  assert.deepEqual(readVault(folder), original);
  for (const length of [0, 16385]) {
    assert.throws(() => consumeVault(folder, Buffer.alloc(length)), invalid);
  }
  for (const wrong of [original.subarray(1), view]) {
    assert.throws(() => consumeVault(folder, wrong), /device-vault-mismatch/);
  }
  assert.deepEqual(readVault(folder), original);
  consumeVault(folder, original);
  lost(folder);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT envelope FROM vault WHERE id=1").get()?.["envelope"], null);
  } finally {
    db.close();
  }
}

function filesystem(folder: string) {
  const path = join(folder, "device.sqlite");
  const other = join(folder, "other.sqlite");
  chmodSync(folder, 0o755);
  assert.throws(() => createVault(folder, envelope), invalid);
  chmodSync(folder, 0o700);
  symlinkSync(folder, folder + "-alias");
  assert.throws(() => createVault(folder + "-alias", envelope), invalid);
  writeFileSync(path, "", { mode: 0o600 });
  assert.throws(() => readVault(folder), invalid);
  assert.throws(() => createVault(folder, envelope), invalid);
  unlinkSync(path);
  createVault(folder, envelope);
  chmodSync(path, 0o644);
  assert.throws(() => readVault(folder), invalid);
  chmodSync(path, 0o600);
  linkSync(path, other);
  assert.throws(() => consumeVault(folder, envelope), invalid);
  unlinkSync(other);
  renameSync(path, other);
  symlinkSync(other, path);
  assert.throws(() => consumeVault(folder, envelope), invalid);
  unlinkSync(path);
  createVault(folder, Buffer.of(1));
  assert.throws(() => consumeVault(folder, envelope), /device-vault-mismatch/);
  assert.deepEqual(readVault(folder), Buffer.of(1));
  consumeVault(folder, Buffer.of(1));
}

function damage(folder: string, sql: string) {
  createVault(folder, envelope);
  const db = new DatabaseSync(join(folder, "device.sqlite"));
  try {
    db.exec("PRAGMA ignore_check_constraints=ON;" + sql);
  } finally {
    db.close();
  }
  assert.throws(() => readVault(folder), invalid);
  assert.throws(() => consumeVault(folder, envelope), invalid);
  assert.throws(() => createVault(folder, envelope), invalid);
}

const [action, directory, unlock] = process.argv.slice(2);
if (action === "race" && directory) {
  const copy = readVault(directory);
  assert.deepEqual(copy, envelope);
  process.once("message", () => {
    try {
      consumeVault(directory, copy);
    } catch (error) {
      assert(error instanceof Error);
      assert.equal(error.message, "device-vault-spent");
      process.exitCode = 2;
    }
    process.disconnect();
  });
  process.send?.("ready");
} else if ((action === "before" || action === "after") && directory) {
  killAtCommit(action, (db) => {
    const checkpoint = unlock === "checkpoint";
    if (
      unlock &&
      db.prepare("PRAGMA application_id").get()?.["application_id"] !==
        (checkpoint ? 0x53564347 : 0x53565547)
    )
      return undefined;
    const column = checkpoint ? "identifier" : unlock ? "digest" : "envelope";
    if (db.prepare(`SELECT ${column} FROM vault WHERE id=1`).get()?.[column] !== null)
      return undefined;
    assert.equal(db.prepare("PRAGMA synchronous").get()?.["synchronous"], 2);
    return action;
  });
  if (unlock === "checkpoint") spendSigningCheckpoint(directory, readSigningCheckpoint(directory));
  else if (unlock) consumeDevice(directory, unlock, envelope);
  else consumeVault(directory, envelope);
  assert.fail("missed commit");
} else {
  const base = mkdtempSync(join(tmpdir(), "safevote-device-vault-"));
  const folder = (name: string) => {
    const path = join(base, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  try {
    interruptedCheckpoint(folder("checkpoint-before"), "before");
    interruptedCheckpoint(folder("checkpoint-after"), "after");
    boundaries(folder("bounds"));
    filesystem(folder("files"));
    damage(folder("version"), "PRAGMA user_version=2");
    damage(folder("application"), "PRAGMA application_id=0");
    damage(folder("single-grant"), "PRAGMA application_id=0x53564456");
    damage(folder("empty"), "DELETE FROM vault");
    damage(folder("extra"), "INSERT INTO vault VALUES(2,NULL)");
    damage(folder("length"), "UPDATE vault SET envelope=zeroblob(16385)");
    damage(
      folder("trigger"),
      "CREATE TRIGGER block BEFORE UPDATE ON vault BEGIN SELECT RAISE(IGNORE); END",
    );
    await compete(folder("race"));
    await duringCommit(folder("commit"));
    for (const point of ["before", "after"] as const) {
      interrupted(folder(point), point);
      interruptedGrant(folder("voter-" + point), folder("unlock-" + point), point);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
