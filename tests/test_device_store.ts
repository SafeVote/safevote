// Separate verifier-service processes compete for the final permitted fetch.
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDeviceStore } from "../remote/format2/device-store.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { deviceInclusionFixture } from "./device-inclusion-fixture.ts";

function reply(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(Error("device-fetch worker timed out")), 30000);
    function done(error?: Error, value?: string) {
      clearTimeout(timer);
      child.off("message", received);
      child.off("exit", exited);
      child.off("error", failed);
      if (error) reject(error);
      else if (value !== undefined) resolve(value);
    }
    function received(value: unknown) {
      if (typeof value === "string") done(undefined, value);
      else done(Error("invalid worker reply"));
    }
    function exited(code: number | null, signal: NodeJS.Signals | null) {
      done(Error(`worker exited before fetch reply (${code}, ${signal})`));
    }
    function failed(error: Error) {
      done(error);
    }
    child.once("message", received);
    child.once("exit", exited);
    child.once("error", failed);
  });
}

async function finalFetch(path: string, pins: Pins, query: Buffer, second: number) {
  const args = ["worker", path, pins.definition, pins.election, String(second)];
  const children = [fork(import.meta.filename, args), fork(import.meta.filename, args)];
  try {
    assert.deepEqual(await Promise.all(children.map(reply)), ["ready", "ready"]);
    const results = Promise.all(children.map(reply));
    for (const child of children) child.send(query.toString("hex"));
    return (await results).toSorted();
  } finally {
    for (const child of children) child.kill();
  }
}

function worker() {
  const [, , , path, definition, election, second] = process.argv;
  assert(path && definition && election && second);
  const store = openDeviceStore(path, { definition, election }, () => Number(second));
  assert(typeof process.send === "function");
  process.once("message", (hex: unknown) => {
    assert(typeof hex === "string" && /^[0-9a-f]{72}$/.test(hex));
    const packet = store.fetch(Buffer.from(hex, "hex"));
    store.close();
    assert(typeof process.send === "function");
    process.send(packet ? hash("sha256", packet) : "unavailable");
    process.disconnect();
  });
  process.send("ready");
}

async function exercise(dir: string) {
  const { pins, packet, received } = deviceInclusionFixture();
  const query = packet.subarray(0, 36);
  const path = join(dir, "race.db");
  let now = received;
  const open = (file = path) => openDeviceStore(file, pins, () => now);
  let store = open();
  try {
    assert.equal(store.fetch(query), undefined);
    await store.install(packet);
    const wrongRevision = Buffer.from(query);
    wrongRevision.writeUInt32BE(query.readUInt32BE(32) + 1, 32);
    assert.equal(store.fetch(wrongRevision), undefined);
    const unknown = Buffer.from(query);
    unknown.writeUInt8(unknown.readUInt8(0) ^ 1, 0);
    assert.equal(store.fetch(unknown), undefined);
    assert.deepEqual(store.fetch(query), packet);
    await assert.rejects(store.install(packet));
  } finally {
    store.close();
  }

  assert.deepEqual(await finalFetch(path, pins, query, now), [
    hash("sha256", packet),
    "unavailable",
  ]);
  store = open();
  try {
    assert.equal(store.fetch(query), undefined);
    await assert.rejects(store.install(packet));
    assert.equal(store.fetch(query), undefined);
  } finally {
    store.close();
  }

  const expiry = join(dir, "expiry.db");
  store = open(expiry);
  try {
    await store.install(packet);
    now = received + 59;
    assert.deepEqual(store.fetch(query), packet);
    now++;
    assert.equal(store.fetch(query), undefined);
  } finally {
    store.close();
  }
  now = received + 59;
  store = open(expiry);
  try {
    assert.equal(store.fetch(query), undefined);
  } finally {
    store.close();
  }

  const monotonic = join(dir, "monotonic.db");
  now = received;
  store = open(monotonic);
  try {
    await store.install(packet);
    now++;
    assert.deepEqual(store.fetch(query), packet);
  } finally {
    store.close();
  }
  store = open(monotonic);
  try {
    now--;
    assert.equal(store.fetch(query), undefined);
    now++;
    assert.deepEqual(store.fetch(query), packet);
  } finally {
    store.close();
  }

  const corrupted = join(dir, "corrupted.db");
  now = received;
  store = open(corrupted);
  try {
    await store.install(packet);
    assert.deepEqual(store.fetch(query), packet);
  } finally {
    store.close();
  }
  const damaged = Buffer.from(packet);
  damaged.writeUInt8(damaged.readUInt8(damaged.length - 1) ^ 1, damaged.length - 1);
  for (const [bytes, used] of [
    [damaged, 1],
    [packet, 0],
  ] as const) {
    const db = new DatabaseSync(corrupted);
    try {
      assert.equal(
        db.prepare("UPDATE device_fetch SET packet=?,used=?").run(bytes, used).changes,
        1,
      );
    } finally {
      db.close();
    }
    const observed = open(corrupted);
    try {
      assert.throws(() => observed.fetch(query), /invalid-device-store/);
    } finally {
      observed.close();
    }
  }

  for (const field of ["definition", "election"] as const) {
    const wrong = { ...pins, [field]: "00".repeat(32) };
    assert.notEqual(pins[field], wrong[field]);
    assert.throws(() => openDeviceStore(path, wrong, () => now).close());
    const other = openDeviceStore(join(dir, "wrong-" + field + ".db"), wrong, () => now);
    try {
      await assert.rejects(other.install(packet));
      assert.equal(other.fetch(query), undefined);
    } finally {
      other.close();
    }
  }
  const unsupported = deviceInclusionFixture(["draft-check"]);
  const unsupportedStore = openDeviceStore(
    join(dir, "unsupported.db"),
    unsupported.pins,
    () => received,
  );
  try {
    await assert.rejects(unsupportedStore.install(unsupported.packet));
    assert.equal(unsupportedStore.fetch(unsupported.packet.subarray(0, 36)), undefined);
  } finally {
    unsupportedStore.close();
  }
}

if (process.argv[2] === "worker") {
  worker();
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-device-store-"));
  try {
    await exercise(dir);
    console.log(
      "Second-device fetch limits survive process races, restart, clock rollback and reinstallation.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
