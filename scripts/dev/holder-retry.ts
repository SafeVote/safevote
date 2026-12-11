// A device-local slot for the original assignment. A missing database is
// never provisioned during recovery. Restoring an older copy can lose progress.
import { hash } from "node:crypto";
import { lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { privateFile } from "../../remote/format2/count-signer-checkpoint.ts";
import { readOriginalAssignment } from "../../ui/format2-voter/assignment.ts";
import { maxRetryBytes, type RetryStorage } from "../../ui/format2-voter/retry.ts";
import type { Assignment } from "../../ui/format2-voter/session.ts";
import { privateFolder } from "./file-signer.ts";

const schema = `CREATE TABLE retry(
  id INTEGER PRIMARY KEY CHECK(id=1),
  binding TEXT NOT NULL CHECK(length(binding)=64),
  pending BLOB CHECK(pending IS NULL OR length(pending) BETWEEN 1 AND ${maxRetryBytes})
) STRICT`;

function unavailable(): never {
  throw Error("retry-unavailable");
}

async function openSlot(folder: string, binding: string, create: boolean): Promise<RetryStorage> {
  const initial = await privateFolder(folder);
  const path = join(folder, "retry.sqlite");
  const { db, atomic } = privateFile(path, create, 0x53565259, schema); // SVRY
  let closed = false;
  try {
    const read = db.prepare(`SELECT binding,pending FROM retry
      WHERE id=1 AND (SELECT count(*) FROM retry)=1 AND length(CAST(binding AS BLOB))=64
      AND (pending IS NULL OR length(pending) BETWEEN 1 AND ${maxRetryBytes})`);
    const add = db.prepare(
      "UPDATE retry SET pending=? WHERE id=1 AND binding=? AND pending IS NULL",
    );
    const remove = db.prepare(
      "UPDATE retry SET pending=NULL WHERE id=1 AND binding=? AND pending=?",
    );
    function current() {
      const row = read.get();
      if (!row) unavailable();
      if (row["binding"] !== binding) throw Error("assignment-mismatch");
      const raw = row["pending"];
      if (raw !== null && !(raw instanceof Uint8Array)) unavailable();
      return raw;
    }
    atomic(() => {
      if (lstatSync(path, { bigint: true }).uid !== initial.uid) unavailable();
      if (create) db.prepare("INSERT INTO retry VALUES(1,?,NULL)").run(binding);
      current();
    });
    return {
      async access(change) {
        try {
          const info = await privateFolder(folder);
          if (closed || info.dev !== initial.dev || info.ino !== initial.ino) unavailable();
          return atomic(() => {
            const raw = current();
            if (!change) return raw === null ? undefined : new Uint8Array(raw);
            // The shared envelope authenticates outside the transaction.
            // Compare the original ciphertext again under the write lock.
            const result =
              "add" in change ? add.run(change.add, binding) : remove.run(binding, change.remove);
            if (result.changes !== 1) throw Error("retry-conflict");
            return undefined;
          });
        } catch (error) {
          if (error instanceof Error && error.message === "retry-conflict") throw error;
          return unavailable();
        }
      },
      close() {
        if (!closed) db.close();
        closed = true;
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openHolderAssignment(
  file: File,
  expected: string,
  folder: string,
  create: boolean,
): Promise<Assignment> {
  return readOriginalAssignment(file, expected, async (index) => {
    // A refreshed file, even for this credential, is not the original handoff.
    const binding = hash("sha256", "SafeVote/holder-retry/v1\0" + index + expected);
    try {
      return await openSlot(resolve(folder), binding, create);
    } catch (error) {
      if (error instanceof Error && error.message === "assignment-mismatch") throw error;
      return unavailable();
    }
  });
}
