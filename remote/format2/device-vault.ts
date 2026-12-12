// A rehearsal signer needs both independently stored grants. NULL permanently
// spends a grant. An optional independently kept checkpoint survives
// restores of both local folders. It must itself be protected from rollback.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { privateFolderSync } from "../private-folder.ts";
import { privateFile } from "./count-signer-checkpoint.ts";

const limit = 16384;
const device = {
  name: "device.sqlite",
  application: 0x53564432, // SVD2. Old single-vault signers must refuse this file.
  column: "envelope",
  length: `BETWEEN 1 AND ${limit}`,
} as const;
const grant = {
  name: "unlock-grant.sqlite",
  application: 0x53565547, // SVUG
  column: "digest",
  length: "= 32",
} as const;

const checkpoint = {
  name: "signing-checkpoint.sqlite",
  application: 0x53564347, // SVCG
  column: "identifier",
  length: "= 32",
} as const;
const restart = {
  name: "restart-grant.sqlite",
  application: 0x53564452, // SVDR
  column: "identifier",
  length: "= 32",
} as const;
type Slot = typeof device | typeof grant | typeof checkpoint | typeof restart;

class VaultError extends Error {}

function invalid(): never {
  throw new VaultError("invalid-device-vault");
}

function snapshot(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit) invalid();
  return Buffer.from(bytes);
}

function digest(envelope: Buffer) {
  return createHash("sha256").update(envelope).digest();
}

function transaction<T>(
  slot: Slot,
  folder: string,
  fresh: boolean,
  work: (db: DatabaseSync) => T,
): T {
  try {
    const initial = privateFolderSync(folder);
    const path = join(folder, slot.name);
    const column = slot.column;
    const schema = `CREATE TABLE vault(
  id INTEGER PRIMARY KEY CHECK(id=1),
  ${column} BLOB CHECK(${column} IS NULL OR length(${column}) ${slot.length})
) STRICT`;
    const { db, atomic } = privateFile(path, fresh, slot.application, schema);
    try {
      db.exec("PRAGMA secure_delete=ON");
      return atomic(() => {
        if (lstatSync(path, { bigint: true }).uid !== initial.uid) invalid();
        const result = work(db);
        const current = privateFolderSync(folder);
        if (current.dev !== initial.dev || current.ino !== initial.ino) invalid();
        return result;
      });
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof VaultError) throw error;
    return invalid();
  }
}

function read(slot: Slot, db: DatabaseSync) {
  const column = slot.column;
  const row = db
    .prepare(`SELECT ${column} FROM vault WHERE id=1
    AND (SELECT count(*) FROM vault)=1
    AND (${column} IS NULL OR length(${column}) ${slot.length})`)
    .get();
  const value = row?.[column];
  if (value === null) return null;
  if (!(value instanceof Uint8Array)) invalid();
  return snapshot(value);
}

function create(slot: Slot, folder: string, data: Buffer) {
  transaction(slot, folder, true, (db) => {
    db.prepare("INSERT INTO vault VALUES(1,?)").run(data);
    if (!read(slot, db)?.equals(data)) invalid();
  });
}

function active(slot: Slot, folder: string) {
  return transaction(slot, folder, false, (db) => {
    const data = read(slot, db);
    if (!data) throw new VaultError("device-vault-spent");
    return data;
  });
}

// BEGIN IMMEDIATE covers the comparison and replacement in each private file.
function consume(slot: Slot, folder: string, data: Buffer) {
  transaction(slot, folder, false, (db) => {
    const changed = db
      .prepare(`UPDATE vault SET ${slot.column}=NULL WHERE id=1 AND ${slot.column}=?`)
      .run(data);
    if (changed.changes !== 1) {
      if (read(slot, db) === null) throw new VaultError("device-vault-spent");
      throw new VaultError("device-vault-mismatch");
    }
    if (read(slot, db) !== null) invalid();
  });
}

// The checkpoint stores one random public identifier before use and NULL
// afterwards. Neither the ballot nor its key is written to the checkpoint.
export function createSigningCheckpoint(folder: string): Buffer {
  const id = randomBytes(32);
  create(checkpoint, folder, id);
  return id;
}

export function readSigningCheckpoint(folder: string): Buffer {
  return active(checkpoint, folder);
}

export function spendSigningCheckpoint(folder: string, id: Buffer): void {
  consume(checkpoint, folder, snapshot(id));
}

// A custodian authorizes a single pre-signing restart for the active checkpoint.
// Exclusive creation also refuses an existing spent grant.
export function createRestartGrant(folder: string, id: Buffer): void {
  const expected = snapshot(id);
  if (!readSigningCheckpoint(folder).equals(expected))
    throw new VaultError("device-vault-mismatch");
  create(restart, folder, expected);
}

// Commit the separate restart spend before releasing the resumed device.
// The signing checkpoint remains available for its ordinary pre-signature spend.
export function spendRestartGrant(folder: string, id: Buffer): void {
  consume(restart, folder, snapshot(id));
}

export function createVault(folder: string, envelope: Uint8Array): void {
  create(device, folder, snapshot(envelope));
}

export function readVault(folder: string): Buffer {
  return active(device, folder);
}

export function consumeVault(folder: string, expected: Uint8Array): void {
  consume(device, folder, snapshot(expected));
}

export function retainDevice(folder: string, unlockFolder: string, envelope: Uint8Array): void {
  const data = snapshot(envelope);
  create(grant, unlockFolder, digest(data));
  create(device, folder, data);
}

export function readDevice(folder: string, unlockFolder: string): Buffer {
  const data = readVault(folder);
  if (!active(grant, unlockFolder).equals(digest(data)))
    throw new VaultError("device-vault-mismatch");
  return data;
}

// An interrupted first commit may already have spent the unlock grant.
// Neither store is repaired from its peer. Both FULL commits must return
// before the retained child can consume any independent checkpoint.
export function consumeDevice(folder: string, unlockFolder: string, expected: Uint8Array): void {
  const data = snapshot(expected);
  if (!readVault(folder).equals(data)) throw new VaultError("device-vault-mismatch");
  consume(grant, unlockFolder, digest(data));
  consume(device, folder, data);
}
