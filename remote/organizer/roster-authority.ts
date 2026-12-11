// Local rehearsal only. Protect the custodian's file separately from the
// organizer's journal. A public ID detects accidental substitution, and a
// checksum detects damage. Neither authenticates freshness after a restore.
import { createHash, randomBytes } from "node:crypto";
import { isFields } from "../fields.ts";
import { digest, privateFile } from "../format2/count-signer-checkpoint.ts";
import type { RosterPolicy } from "../format2/roster-approval.ts";
import {
  initialRosterSnapshot,
  openRosterRecovery,
  type RosterAuthority,
  type RosterRecovery,
  type RosterSnapshot,
  type RosterStage,
} from "./roster-recovery.ts";

const limit = 1 << 20;
const schema = `CREATE TABLE roster_checkpoint(
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  identity TEXT NOT NULL, checksum TEXT NOT NULL,
  body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND ${limit})
) STRICT`;

function mismatch(): never {
  throw Error("roster.unavailable");
}

// Decode only the storage shape. The guard replays the ordered decisions
// against the separately supplied stages and last observation under lock.
function policy(x: unknown): x is RosterPolicy {
  return (
    isFields(x) &&
    digest(x["issuer"]) &&
    digest(x["reference"]) &&
    digest(x["roster"]) &&
    Number.isSafeInteger(x["revision"])
  );
}

function stage(x: unknown): boolean {
  if (!isFields(x) || typeof x["id"] !== "string" || !policy(x["policy"])) return false;
  const scope = x["scope"];
  return (
    isFields(scope) && digest(scope["code"]) && digest(scope["roll"]) && digest(scope["definition"])
  );
}

function snapshot(x: unknown): x is RosterSnapshot {
  if (!isFields(x)) return false;
  const {
    initial,
    reviews,
    serial,
    path,
    term,
    original,
    successor,
    issuer,
    reference,
    revision,
    roster,
    log,
  } = x;
  return (
    policy(initial) &&
    Array.isArray(reviews) &&
    reviews.every(stage) &&
    Number.isSafeInteger(serial) &&
    Array.isArray(path) &&
    path.length <= 6 &&
    path.every((step: unknown) => step === "change" || step === "update" || step === "claim") &&
    Number.isSafeInteger(term) &&
    digest(original) &&
    (successor === null || digest(successor)) &&
    (issuer === null || digest(issuer)) &&
    digest(reference) &&
    Number.isSafeInteger(revision) &&
    digest(roster) &&
    Array.isArray(log) &&
    log.length <= 2 &&
    log.every(
      (entry: unknown) =>
        isFields(entry) &&
        stage(entry) &&
        digest(entry["challenge"]) &&
        typeof entry["statement"] === "string" &&
        typeof entry["signature"] === "string",
    )
  );
}

export function openRosterAuthority(
  path: string,
  original: RosterPolicy,
  reviews: readonly RosterStage[],
  mode: "create" | { id: string; prior?: RosterSnapshot },
): RosterRecovery & { readonly id: string; close(): void } {
  const initial = initialRosterSnapshot(original, reviews);
  // Leave room for two complete claims (each stage plus a 1 KiB statement
  // in hex, signature and challenge), six decisions and the successor key.
  // Never provision a file whose size cap could strand a later withdrawal.
  const opening = Buffer.from(JSON.stringify(initial));
  if (opening.length > limit - 16 * 1024) mismatch();
  const id = mode === "create" ? randomBytes(32).toString("hex") : mode.id;
  if (!digest(id)) mismatch();
  const checksum = (body: Uint8Array) =>
    createHash("sha256")
      .update("SafeVote/roster-checkpoint/v1\0")
      .update(id)
      .update(body)
      .digest("hex");
  const { db, atomic } = privateFile(path, mode === "create", 0x53565241, schema); // SVRA
  try {
    const read = db.prepare(`SELECT checksum,body FROM roster_checkpoint
      WHERE slot=1 AND identity=? AND length(CAST(identity AS BLOB))=64
        AND length(CAST(checksum AS BLOB))=64 AND length(body) BETWEEN 1 AND ${limit}
        AND (SELECT count(*) FROM roster_checkpoint)=1`);
    const write = db.prepare(`UPDATE roster_checkpoint SET checksum=?,body=?
      WHERE slot=1 AND identity=? AND checksum=?`);
    function current() {
      const row = read.get(id);
      const bytes = row?.["body"];
      if (!(bytes instanceof Uint8Array) || checksum(bytes) !== row?.["checksum"]) mismatch();
      const body = Buffer.from(bytes);
      const data: unknown = JSON.parse(body.toString("utf8"));
      if (!snapshot(data) || !body.equals(Buffer.from(JSON.stringify(data)))) mismatch();
      return data;
    }
    if (mode === "create") {
      atomic(() => {
        db.prepare("INSERT INTO roster_checkpoint VALUES(1,?,?,?)").run(
          id,
          checksum(opening),
          opening,
        );
        current();
      });
    }
    // Keep the write port private. No caller can supply arbitrary history
    // to save, and the guard gets the claim permission only after COMMIT.
    const authority: RosterAuthority = {
      atomic(work) {
        return atomic(() => {
          const head = current();
          const before = checksum(Buffer.from(JSON.stringify(head)));
          return work(head, (next) => {
            const body = Buffer.from(JSON.stringify(next));
            const after = checksum(body);
            if (
              next.serial !== head.serial + 1 ||
              write.run(after, body, id, before).changes !== 1 ||
              JSON.stringify(current()) !== JSON.stringify(next)
            )
              mismatch();
          });
        });
      },
    };
    const guard = openRosterRecovery(
      initial.initial,
      initial.reviews,
      authority,
      mode === "create" ? undefined : mode.prior,
    );
    return { ...guard, id, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
