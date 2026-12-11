// Development load trial only. The two primary backends use the same private
// per-position SQLite signer. Inspect its stopped main files, never the keys,
// requests or signature bytes. No file names or positions enter the report.
import assert from "node:assert/strict";
import { closeSync, constants, fstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { admissionSignerPath } from "../remote/format2/admission-files.ts";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { fieldsOf } from "./helpers.ts";

interface Storage {
  files: number;
  logicalBytes: number;
  fileChanges: number;
}

// New main files in rollback journal mode. Schema creation, initialization,
// begin and two grant/retain pairs each advance the file change counter once.
// This measures neither physical writes nor the separate custody checkpoint.
const changes = 7;
const maxBytes = 1024 * 1024;

export function checkedStorage(input: unknown, count: number): Storage {
  const value = fieldsOf(input);
  const { files, logicalBytes, fileChanges } = value;
  assert(Number.isSafeInteger(count) && count >= 2 && count <= 64);
  assert(Object.keys(value).length === 3 && files === count);
  assert(
    typeof logicalBytes === "number" &&
      Number.isSafeInteger(logicalBytes) &&
      logicalBytes >= count * 6810 &&
      logicalBytes <= count * maxBytes &&
      logicalBytes % 512 === 0,
  );
  assert(typeof fileChanges === "number" && fileChanges === changes * count);
  return { files, logicalBytes, fileChanges };
}

function inspect(path: string) {
  const stopped = stoppedSQLite(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const header = Buffer.alloc(100);
  let bytes;
  try {
    const info = fstatSync(fd);
    bytes = info.size;
    assert(info.isFile() && info.nlink === 1 && !(info.mode & 0o077) && info.size <= maxBytes);
    assert(readSync(fd, header, 0, header.length, 0) === header.length);
  } finally {
    closeSync(fd);
  }
  // SQLite database header. Require rollback read/write versions and a
  // current in-header page count before interpreting the counter at 24.
  const fileChanges = header.readUInt32BE(24);
  const size = header.readUInt16BE(16);
  const pageBytes = size === 1 ? 65536 : size;
  assert(header[18] === 1 && header[19] === 1 && header.readUInt32BE(92) === fileChanges);
  assert(header.readUInt32BE(28) * pageBytes === bytes && fileChanges === changes);
  const db = new DatabaseSync(stopped.uri, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    const complete = db
      .prepare(`SELECT 1 FROM witness
      WHERE id=1 AND revision=5 AND length(signatures)=6810 AND (SELECT count(*) FROM witness)=1`)
      .get();
    assert(complete);
  } finally {
    db.close();
  }
  stopped.check();
  return { bytes, fileChanges };
}

export function signerStorage(folder: string, from: number, count: number): Storage {
  assert(Number.isSafeInteger(count) && count >= 2 && count <= 64);
  assert(Number.isSafeInteger(from) && from > 0 && from + count <= 256);
  const expected = new Set(
    Array.from({ length: count }, (_, i) => admissionSignerPath(folder, from + i)),
  );
  const dir = opendirSync(folder);
  let entries = 0,
    files = 0,
    logicalBytes = 0,
    fileChanges = 0;
  try {
    for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
      assert(++entries <= 128);
      if (!/^admission-/i.test(entry.name)) continue;
      const path = join(folder, entry.name);
      assert(expected.delete(path) && entry.isFile());
      const current = inspect(path);
      files++;
      logicalBytes += current.bytes;
      fileChanges += current.fileChanges;
    }
  } finally {
    dir.closeSync();
  }
  return checkedStorage({ files, logicalBytes, fileChanges }, count);
}
