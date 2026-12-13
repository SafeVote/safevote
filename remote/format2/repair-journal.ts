// The supervisor keeps this file outside the installation being repaired and
// retains its acknowledged head independently to detect a restored database.
import { createHash } from "node:crypto";
import { closeSync, constants, fsyncSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { privateFolderSync } from "../private-folder.ts";
import { privateFile } from "./count-signer-checkpoint.ts";

export interface RepairJournal {
  head(): string;
  entries(): readonly string[];
  append(expected: string, value: string): string;
  close(): void;
}

const empty = "0".repeat(64);
const maxBytes = 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const application = 0x5356524a; // SVRJ
const schema = `CREATE TABLE repair_journal(
  seq INTEGER PRIMARY KEY CHECK(seq>=1),
  payload BLOB NOT NULL CHECK(length(payload) BETWEEN 1 AND ${maxBytes}),
  digest TEXT NOT NULL CHECK(length(digest)=64)
) STRICT`;

function pin(value: string) {
  if (typeof value !== "string" || value.length !== 64 || /[^0-9a-f]/.test(value))
    throw Error("invalid-repair-head");
}

function encode(value: string) {
  if (typeof value !== "string" || value.length > maxBytes || !value.isWellFormed())
    throw Error("invalid-repair-entry");
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > maxBytes) throw Error("invalid-repair-entry");
  try {
    JSON.parse(value);
  } catch {
    throw Error("invalid-repair-entry");
  }
  return bytes;
}

// Domain, preceding raw 32-byte digest, u64be sequence, u32be byte length,
// and the exact UTF-8 JSON. No JSON reserialization occurs during replay.
function digest(previous: string, sequence: number, bytes: Uint8Array) {
  const sizes = Buffer.alloc(12);
  sizes.writeBigUInt64BE(BigInt(sequence));
  sizes.writeUInt32BE(bytes.length, 8);
  return createHash("sha256")
    .update("SafeVote/repair-journal/v1\0", "utf8")
    .update(Buffer.from(previous, "hex"))
    .update(sizes)
    .update(bytes)
    .digest("hex");
}

function journal(path: string, expected: string, create: boolean): RepairJournal {
  pin(expected);
  const folder = dirname(resolve(path));
  privateFolderSync(folder);
  const { db, atomic } = privateFile(path, create, application, schema);
  try {
    db.exec("PRAGMA fullfsync=ON; PRAGMA synchronous=EXTRA");
    if (create) {
      const dir = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        fsyncSync(dir);
      } finally {
        closeSync(dir);
      }
    }
    const scan = db.prepare("SELECT seq,payload,digest FROM repair_journal ORDER BY seq");
    const insert = db.prepare("INSERT INTO repair_journal(seq,payload,digest) VALUES(?,?,?)");
    // Also retain the last prefix observed by this handle. Reads can advance
    // to a concurrent writer's append, but never return an older or forked chain.
    let floor = { size: 0, digest: empty };
    function replay(values?: string[]) {
      let size = 0;
      let current = empty;
      for (const row of scan.iterate()) {
        const bytes = row["payload"];
        if (row["seq"] !== ++size || !(bytes instanceof Uint8Array) || bytes.length > maxBytes)
          throw Error("invalid-repair-journal");
        current = digest(current, size, bytes);
        if (current !== row["digest"]) throw Error("invalid-repair-journal");
        if (size === floor.size && current !== floor.digest) throw Error("repair-head-mismatch");
        try {
          const value = decoder.decode(bytes);
          JSON.parse(value);
          values?.push(value);
        } catch {
          throw Error("invalid-repair-journal");
        }
      }
      if (size < floor.size) throw Error("repair-head-mismatch");
      return { size, digest: current };
    }
    const saved = atomic(() => replay());
    if (saved.digest !== expected) throw Error("repair-head-mismatch");
    floor = saved;
    return {
      head() {
        floor = atomic(() => replay());
        return floor.digest;
      },
      entries() {
        const values: string[] = [];
        floor = atomic(() => replay(values));
        return values;
      },
      append(prior, value) {
        pin(prior);
        const bytes = encode(value);
        floor = atomic(() => {
          const now = replay();
          if (prior !== now.digest) throw Error("repair-head-mismatch");
          const size = now.size + 1;
          const next = digest(prior, size, bytes);
          insert.run(size, bytes, next);
          return { size, digest: next };
        });
        return floor.digest;
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function createRepairJournal(path: string): RepairJournal {
  return journal(path, empty, true);
}

export function openRepairJournal(path: string, expected: string): RepairJournal {
  return journal(path, expected, false);
}
