// Inspect two stopped copies while the supervisor holds the intake and signing
// fence. A previously retained report provides the independent comparison.
import { createHash, hash, type Hash } from "node:crypto";
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { statement } from "../sqlite.ts";
import { readRetainedSnapshot } from "./prefix.ts";
import { checkReserved, verifiedWindowHead, type Pins } from "./recording.ts";
import { compareRecovery } from "./recovery-snapshot.ts";
import { readPrimary } from "./sqlite-snapshot.ts";
import { stoppedSQLite } from "./stopped-sqlite.ts";

export interface EvidencePaths {
  pins: Pins;
  opening: Buffer;
  primaryPath: string;
  retainedPath: string;
}

export interface RepairEvidence {
  history: string;
  checkpoints: string;
  ballots: string;
  frozen: boolean;
  high: number | null;
  size: number;
  root: string;
  opens: number | null;
  closes: number | null;
}

// Use fixed-width positions and length-delimited bytes so empty credentials,
// packet boundaries, and every signed witness note are bound to their slot.
function uint32(n: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
}
function append(digest: Hash, bytes: Uint8Array): void {
  digest.update(uint32(bytes.length)).update(bytes);
}

export async function inspectRepair(paths: EvidencePaths): Promise<RepairEvidence> {
  if (
    !Buffer.isBuffer(paths.opening) ||
    !paths.opening.length ||
    paths.opening.length > 16 * 1024 * 1024
  )
    throw Error("limits.exceeded");
  const pins = { ...paths.pins };
  const opening = Buffer.from(paths.opening);
  const primaryFile = stoppedSQLite(paths.primaryPath);
  const retainedFile = stoppedSQLite(paths.retainedPath, "invalid-prefix");
  const first = lstatSync(primaryFile.file, { bigint: true });
  const second = lstatSync(retainedFile.file, { bigint: true });
  if (first.dev === second.dev && first.ino === second.ino) throw Error("repair-copies-alias");
  const primary = await readPrimary(primaryFile.file, pins, opening);
  if (primary.pending || primary.stages.length) throw Error("repair-unfinished");
  const initial = await verifiedWindowHead(pins, opening);
  const checkpoints = createHash("sha256").update("safevote-repair-checkpoints-v1\0");
  const ballots = createHash("sha256").update("safevote-repair-ballots-v1\0");

  const db = new DatabaseSync(primaryFile.uri, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN");
    // Guarded writers and separately installed schedules need custody journals
    // beyond these two files. Nor can an ordinary marker erase a close binding.
    if (
      !db
        .prepare(`SELECT 1 FROM election WHERE id=1 AND custody_id='ordinary'
      AND activation_size IS NULL AND activation_digest IS NULL
      AND (SELECT user_version FROM pragma_user_version)=2
      AND (SELECT count(*) FROM close_binding)=1
      AND EXISTS (SELECT 1 FROM close_binding WHERE id=1 AND
        (ledger_id,reservation_id,definition,code,size,root,history_digest)
        IS (NULL,NULL,NULL,NULL,NULL,NULL,NULL))`)
        .get()
    )
      throw Error("repair-unsupported-store");
    const same = db.prepare("SELECT 1 FROM history WHERE size=? AND root=? AND history=?");
    const slots = statement<{ payload: Uint8Array; credential: Uint8Array; note: Uint8Array }>(
      db,
      "SELECT payload,credential,note FROM slots WHERE position=? AND note IS NOT NULL",
    );
    let expected = initial.size;
    let previous: Buffer | undefined;
    const retained = await readRetainedSnapshot(
      retainedFile.file,
      pins,
      opening,
      async ({ size, root, history }) => {
        if (size !== expected || !same.get(size, root, history)) throw Error("repair-checkpoint");
        expected++;
        checkpoints.update(uint32(size)).update(Buffer.from(root, "hex"));
        append(checkpoints, history);
        if (previous) {
          const position = size - 1;
          const slot = slots.get(position);
          if (!slot) throw Error("repair-missing-slot");
          const result = await checkReserved(
            pins,
            previous,
            Buffer.from(slot.payload),
            Buffer.from(slot.credential),
            Buffer.from(slot.note),
          );
          if (
            result.position !== position ||
            result.root !== root ||
            !result.history.equals(history)
          )
            throw Error("repair-slot");
          ballots.update(uint32(position));
          append(ballots, slot.payload);
          append(ballots, slot.credential);
          append(ballots, slot.note);
        }
        previous = history;
      },
    );
    const comparison = await compareRecovery(pins, primary, retained);
    if (
      comparison.history !== "identical" ||
      comparison.freeze !== "equal" ||
      (comparison.clock !== "equal" && comparison.clock !== "manual")
    )
      throw Error("repair-discrepancy");
    primaryFile.check();
    retainedFile.check();
    return {
      history: hash("sha256", retained.history),
      checkpoints: checkpoints.digest("hex"),
      ballots: ballots.digest("hex"),
      frozen: retained.frozen,
      high: retained.high,
      size: retained.size,
      root: retained.root,
      opens: initial.window?.opens ?? null,
      closes: initial.window?.closes ?? null,
    };
  } finally {
    db.close();
  }
}
