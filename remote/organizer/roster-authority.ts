// Local rehearsal only. Protect the custodian's file separately from the
// organizer's journal. A public ID detects accidental substitution, and a
// checksum detects damage. Neither authenticates freshness after a restore.
import { createHash, hash, randomBytes } from "node:crypto";
import { isFields } from "../fields.ts";
import { digest, privateFile } from "../format2/count-signer-checkpoint.ts";
import { replayRosterApproval, type RosterPolicy } from "../format2/roster-approval.ts";
import {
  advanceRosterSnapshot,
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
    path.length <= 7 &&
    path.every(
      (step: unknown) =>
        step === "change" || step === "update" || step === "claim" || step === "bind",
    ) &&
    (x["pollDigest"] === undefined || digest(x["pollDigest"])) &&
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
        Number.isSafeInteger(entry["issued"]) &&
        Number.isSafeInteger(entry["claimed"]) &&
        typeof entry["statement"] === "string" &&
        typeof entry["signature"] === "string",
    )
  );
}

type Group = readonly RosterSnapshot[];
interface Plan {
  readonly original: RosterPolicy;
  readonly reviews: readonly RosterStage[];
}

export interface RosterReview {
  readonly id: string;
  readonly prior: Group;
  readonly reviewedDigest: string;
}

interface Custodian {
  readonly id: string;
  authority(reference: string): RosterRecovery;
  checkpoint(): Group;
  exportCheckpoint(): { bytes: Buffer; digest: string };
  close(this: void): void;
}

// Only signature replay creates a review. A copied digest or a structurally
// similar object cannot stand in for it or for a live custodian.
const imports = new WeakSet<RosterReview>();
const opened = new WeakSet<Custodian>();

export function confirmRosterReview(group: Custodian, review: RosterReview): void {
  if (
    !opened.has(group) ||
    !imports.has(review) ||
    group.id !== review.id ||
    group.exportCheckpoint().digest !== review.reviewedDigest
  )
    mismatch();
}

// A challenge is spent across the entire approved group, including withdrawn
// registrars. Reuse the ordered per-reference logs as the only spent set.
function advance(prior: Group, next: Group): Group {
  if (next.length !== prior.length) mismatch();
  const spent = new Set<string>();
  return Object.freeze(
    prior.map((before, index) => {
      const head = advanceRosterSnapshot(before, next[index] ?? mismatch());
      for (const { challenge } of head.log) {
        if (spent.has(challenge)) mismatch();
        spent.add(challenge);
      }
      return head;
    }),
  );
}

function reviewed(plans: readonly Plan[], prior?: Group) {
  const initial = plans
    .map(({ original, reviews }) => initialRosterSnapshot(original, reviews))
    .toSorted((a, b) => (a.reference < b.reference ? -1 : a.reference > b.reference ? 1 : 0));
  if (!initial.length || new Set(initial.map((s) => s.reference)).size !== initial.length)
    mismatch();
  const codes = new Set<string>();
  for (const head of initial) {
    for (const code of new Set(head.reviews.map((s) => s.scope.code))) {
      if (codes.has(code)) mismatch();
      codes.add(code);
    }
  }
  // Reserve space per reference for two claims including hex statements,
  // seven decisions, a binding digest and the successor key. A later withdrawal must always fit.
  const opening = Buffer.from(JSON.stringify(initial));
  if (opening.length > limit - 16 * 1024 * initial.length) mismatch();
  if (prior !== undefined && !Array.isArray(prior)) mismatch();
  return { initial, opening, floor: prior === undefined ? initial : advance(initial, prior) };
}

// Decode the same bounded representation for both SQLite and the reviewer.
// Only re-encode the validated, reconstructed state, never arbitrary JSON.
function decode(body: Buffer, floor: Group): Group {
  let data: unknown;
  try {
    data = JSON.parse(body.toString("utf8"));
  } catch {
    mismatch();
  }
  if (!Array.isArray(data) || !data.every(snapshot)) mismatch();
  const heads = advance(floor, data);
  if (!body.equals(Buffer.from(JSON.stringify(heads)))) mismatch();
  return heads;
}

// The portable checkpoint is exactly the input to the stored checksum.
function header(id: string) {
  if (!digest(id)) mismatch();
  return Buffer.from("SafeVote/roster-group/v2\0" + id);
}

// The reviewer authenticates the current digest and ID independently.
// A review pins the exact checkpoint on reopen. It cannot rebuild a missing
// custodian, establish freshness by itself or grant permission to dispatch.
export async function importRosterCheckpoint(
  bytes: Uint8Array,
  plans: readonly Plan[],
  expected: { id: string; digest: string; prior?: Group },
): Promise<RosterReview> {
  const { id, digest: pin, prior } = expected;
  const tag = header(id);
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length <= tag.length ||
    bytes.length > tag.length + limit ||
    !digest(pin)
  )
    mismatch();
  const packet = Buffer.from(bytes);
  if (!packet.subarray(0, tag.length).equals(tag) || hash("sha256", packet) !== pin) mismatch();
  // Finish canonical decoding and freeze the entire snapshot before the first
  // await. Recheck even withdrawn keys and previously observed claims. Serial
  // calls bound native verifier concurrency independently of group size.
  const heads = decode(packet.subarray(tag.length), reviewed(plans, prior).floor);
  try {
    for (const head of heads)
      for (const claim of head.log) await replayRosterApproval(claim.policy, claim.scope, claim);
  } catch {
    mismatch();
  }
  const review = Object.freeze({ id, prior: heads, reviewedDigest: pin });
  imports.add(review);
  return review;
}

// All references sharing challenges must use this one independently held
// checkpoint. Membership is pinned at creation, in reference order.
export function openRosterGroup(
  path: string,
  plans: readonly Plan[],
  mode: "create" | { id: string; prior?: Group; reviewedDigest?: string },
): Custodian {
  const { initial, opening, floor } = reviewed(plans, mode === "create" ? undefined : mode.prior);
  let observed = floor;
  const id = mode === "create" ? randomBytes(32).toString("hex") : mode.id;
  const tag = header(id);
  const checksum = (body: Uint8Array) =>
    createHash("sha256").update(tag).update(body).digest("hex");
  const { db, atomic } = privateFile(path, mode === "create", 0x53565247, schema); // SVRG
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
      return decode(Buffer.from(bytes), observed);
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
    // Check every member, even when only one election is active. No
    // permission or new observation escapes a failed commit.
    function transaction<T>(
      work: (heads: Group, save: (index: number, next: RosterSnapshot) => void) => T,
    ): T {
      let saved: Group | undefined;
      const result = atomic(() => {
        observed = current();
        return work(observed, (index, next) => {
          if (next.serial !== (observed[index] ?? mismatch()).serial + 1) mismatch();
          saved = advance(observed, observed.with(index, next));
          const body = Buffer.from(JSON.stringify(saved));
          const before = checksum(Buffer.from(JSON.stringify(observed)));
          if (
            write.run(checksum(body), body, id, before).changes !== 1 ||
            JSON.stringify(current()) !== JSON.stringify(saved)
          )
            mismatch();
        });
      });
      if (saved) observed = saved;
      return result;
    }
    const checkpoint = () => transaction((heads) => heads);
    // A prior alone sets a floor for normal operation. A stopped restore
    // must match the exact snapshot whose signatures the reviewer checked.
    const openingHeads = checkpoint();
    if (
      mode !== "create" &&
      "reviewedDigest" in mode &&
      checksum(Buffer.from(JSON.stringify(openingHeads))) !== mode.reviewedDigest
    )
      mismatch();
    const group: Custodian = {
      id,
      checkpoint,
      exportCheckpoint() {
        const bytes = Buffer.concat([tag, Buffer.from(JSON.stringify(checkpoint()))]);
        return { bytes, digest: hash("sha256", bytes) };
      },
      close: () => db.close(),
      authority(reference) {
        const index = initial.findIndex((head) => head.reference === reference);
        const plan = initial[index] ?? mismatch();
        const port: RosterAuthority = {
          atomic(work) {
            return transaction((heads, save) =>
              work(heads[index] ?? mismatch(), (next) => save(index, next)),
            );
          },
        };
        return openRosterRecovery(plan.initial, plan.reviews, port);
      },
    };
    opened.add(group);
    return Object.freeze(group);
  } catch (error) {
    db.close();
    throw error;
  }
}

// A single-reference rehearsal uses the same schema and guards.
export function openRosterAuthority(
  path: string,
  original: RosterPolicy,
  reviews: readonly RosterStage[],
  mode: "create" | { id: string; prior?: RosterSnapshot },
): RosterRecovery & { readonly id: string; close(): void } {
  const group = openRosterGroup(
    path,
    [{ original, reviews }],
    mode === "create"
      ? mode
      : mode.prior === undefined
        ? { id: mode.id }
        : { id: mode.id, prior: [mode.prior] },
  );
  try {
    return { ...group.authority(original.reference), id: group.id, close: group.close };
  } catch (error) {
    group.close();
    throw error;
  }
}
