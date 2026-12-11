// One local rehearsal grant. NULL is the permanent spent marker. This relies
// on an intact private directory and cannot detect a restored or cloned copy.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { privateFolderSync } from "../private-folder.ts";
import { privateFile } from "./count-signer-checkpoint.ts";

const limit = 16384;
const schema = `CREATE TABLE vault(
  id INTEGER PRIMARY KEY CHECK(id=1),
  envelope BLOB CHECK(envelope IS NULL OR length(envelope) BETWEEN 1 AND ${limit})
) STRICT`;

class VaultError extends Error {}

function invalid(): never {
  throw new VaultError("invalid-device-vault");
}

function snapshot(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit) invalid();
  return Buffer.from(bytes);
}

function transaction<T>(folder: string, create: boolean, work: (db: DatabaseSync) => T): T {
  try {
    const initial = privateFolderSync(folder);
    const path = join(folder, "device.sqlite");
    const { db, atomic } = privateFile(path, create, 0x53564456, schema); // SVDV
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

function read(db: DatabaseSync) {
  const row = db
    .prepare(`SELECT envelope FROM vault WHERE id=1
    AND (SELECT count(*) FROM vault)=1
    AND (envelope IS NULL OR length(envelope) BETWEEN 1 AND ${limit})`)
    .get();
  const value = row?.["envelope"];
  if (value === null) return null;
  if (!(value instanceof Uint8Array)) invalid();
  return snapshot(value);
}

export function createVault(folder: string, envelope: Uint8Array): void {
  const data = snapshot(envelope);
  transaction(folder, true, (db) => {
    db.prepare("INSERT INTO vault VALUES(1,?)").run(data);
    if (!read(db)?.equals(data)) invalid();
  });
}

export function readVault(folder: string): Buffer {
  return transaction(folder, false, (db) => {
    const data = read(db);
    if (!data) throw new VaultError("device-vault-spent");
    return data;
  });
}

// BEGIN IMMEDIATE covers the comparison and replacement. The caller can
// dispatch to the key only after privateFile's synchronous FULL commit.
export function consumeVault(folder: string, expected: Uint8Array): void {
  const data = snapshot(expected);
  transaction(folder, false, (db) => {
    const changed = db
      .prepare("UPDATE vault SET envelope=NULL WHERE id=1 AND envelope=?")
      .run(data);
    if (changed.changes !== 1) {
      if (read(db) === null) throw new VaultError("device-vault-spent");
      throw new VaultError("device-vault-mismatch");
    }
    if (read(db) !== null) invalid();
  });
}
