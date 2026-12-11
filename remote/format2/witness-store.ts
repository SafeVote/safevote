// One supervisor-provisioned checkpoint signing round. Its scope digest
// binds the signing context. A round fixes the number and order of all keys.
// The orchestrator authenticates the request and verifies each signature in Lean.
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { statement } from "../sqlite.ts";
import {
  digest,
  privateFile,
  sameAnchor,
  signerSchema,
  type CountSignerCheckpoint,
  type SignerAnchor,
} from "./count-signer-checkpoint.ts";

export interface WitnessState {
  readonly requestDigest: string;
  readonly signedAt: number;
  readonly signatures: readonly Buffer[];
  readonly pending: boolean;
}

export interface WitnessStore {
  readonly slots: number;
  snapshot(): WitnessState | null;
  begin(requestDigest: string, signedAt: number): WitnessState;
  grant(index: number, authorize: () => void): void;
  retain(index: number, signature: Buffer): void;
  close(): void;
}

const application = 0x53565753; // SVWS
const width = 3405;
const schema = (slots: number) => `CREATE TABLE witness(
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND ${1 + 2 * slots}),
  request_digest TEXT, signed_at INTEGER, signatures BLOB NOT NULL
) STRICT`;

interface Row {
  identity: string;
  revision: number;
  request_digest: string | null;
  signed_at: number | null;
  signatures: Uint8Array;
}

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("witness-signer-mismatch");
}
function validTime(t: number | null): t is number {
  return t !== null && Number.isSafeInteger(t) && t >= 0;
}

// Revision zero is unbound. Revision one fixes the request and time.
// Each key then has an even pending revision and an odd retained revision.
function decode(row: Row): WitnessState | null {
  const { revision, request_digest: requestDigest, signed_at: signedAt, signatures } = row;
  if (revision === 0) {
    match(requestDigest === null && signedAt === null && !signatures.length);
    return null;
  }
  match(digest(requestDigest) && validTime(signedAt));
  const n = Math.floor((revision - 1) / 2);
  match(signatures.length === n * width);
  return {
    requestDigest,
    signedAt,
    pending: revision % 2 === 0,
    signatures: Array.from({ length: n }, (_, i) =>
      Buffer.from(signatures.subarray(i * width, (i + 1) * width)),
    ),
  };
}

function witnessRow(db: DatabaseSync, slots: number) {
  return statement<Row>(
    db,
    `SELECT identity,revision,request_digest,signed_at,signatures FROM witness
       WHERE id=1 AND (SELECT count(*) FROM witness)=1 AND length(CAST(identity AS BLOB))=64
         AND revision BETWEEN 0 AND ${1 + 2 * slots} AND length(signatures)<=${slots * width}
         AND (request_digest IS NULL OR length(CAST(request_digest AS BLOB))=64)
         AND (signed_at IS NULL OR signed_at BETWEEN 0 AND 9007199254740991)`,
  );
}

function anchor(scopeDigest: string, row: Row): SignerAnchor {
  const { identity, revision, request_digest, signed_at, signatures } = row;
  match(digest(identity));
  const hash = createHash("sha256")
    .update("SafeVote/witness-signer/v1\0")
    .update(JSON.stringify([scopeDigest, identity, revision, request_digest, signed_at]))
    .update(signatures)
    .digest("hex");
  return { identity, revision, digest: hash };
}

/** Decode a stopped, immutable copy without opening a live signer handle.
 * Undefined means a different checkpoint, null the matching revision zero. */
export function readStoppedWitness(
  db: DatabaseSync,
  scopeDigest: string,
  expected: SignerAnchor,
): WitnessState | null | undefined {
  match(digest(scopeDigest));
  signerSchema(db, application, schema(2))();
  const row = witnessRow(db, 2).get();
  match(row);
  const state = decode(row);
  return sameAnchor(anchor(scopeDigest, row), expected) ? state : undefined;
}

export function openWitnessStore(
  path: string,
  checkpoint: CountSignerCheckpoint,
  scopeDigest: string,
  create = false,
  slots = 2,
): WitnessStore {
  // The original pair retains its exact schema and checkpoint domain.
  // A larger round pins its width independently of the local schema.
  match(digest(scopeDigest) && Number.isInteger(slots) && slots >= 2 && slots <= 100);
  const scope =
    slots === 2
      ? scopeDigest
      : createHash("sha256")
          .update("SafeVote/witness-group/v1\0")
          .update(JSON.stringify([slots, scopeDigest]))
          .digest("hex");
  if (create) match(checkpoint.snapshot() === null);
  const { db, atomic } = privateFile(path, create, application, schema(slots));
  try {
    const read = witnessRow(db, slots);
    const write = db.prepare("INSERT OR REPLACE INTO witness VALUES(1,?,?,?,?,?)");
    let seen: SignerAnchor | null = null;
    function current() {
      const row = read.get();
      match(row);
      const state = decode(row);
      const saved = anchor(scope, row);
      match(sameAnchor(saved, checkpoint.snapshot()));
      if (seen) {
        match(seen.identity === saved.identity && seen.revision <= saved.revision);
        if (seen.revision === saved.revision) match(sameAnchor(saved, seen));
      }
      seen = saved;
      return { state, saved };
    }

    function save(prior: SignerAnchor | null, state: WitnessState | null) {
      const row = {
        identity: prior?.identity ?? randomBytes(32).toString("hex"),
        revision: prior ? prior.revision + 1 : 0,
        request_digest: state?.requestDigest ?? null,
        signed_at: state?.signedAt ?? null,
        signatures: Buffer.concat(state?.signatures ?? []),
      };
      const next = anchor(scope, row);
      write.run(row.identity, row.revision, row.request_digest, row.signed_at, row.signatures);
      const installed = read.get();
      match(installed && sameAnchor(anchor(scope, installed), next));
      // A crash between the independent CAS and SQLite commit leaves a
      // disagreement. Never complete or repair it by trusting either side.
      checkpoint.change(prior, next);
      match(sameAnchor(next, checkpoint.snapshot()));
      return next;
    }

    if (create) atomic(() => save(null, null));
    atomic(current);
    // A handle can grant only the request it began. Only the live caller
    // which won that grant can save its result. Reopening cannot adopt it.
    let begun: SignerAnchor | undefined;
    let granted: SignerAnchor | undefined;
    return {
      slots,
      snapshot() {
        return atomic(current).state;
      },
      begin(requestDigest, signedAt) {
        match(digest(requestDigest) && validTime(signedAt));
        const round = atomic(() => {
          const { state, saved } = current();
          if (state) {
            match(state.requestDigest === requestDigest);
            return { state, saved };
          }
          const fresh = { requestDigest, signedAt, signatures: [], pending: false };
          return { state: fresh, saved: save(saved, fresh) };
        });
        begun = round.saved;
        seen = round.saved;
        return round.state;
      },
      grant(index, authorize) {
        const next = atomic(() => {
          const { state, saved } = current();
          match(state && begun && index === state.signatures.length && index < slots);
          if (state.pending) throw Error("witness-signer-unresolved");
          match(sameAnchor(begun, saved) && authorize() === undefined);
          return save(saved, { ...state, pending: true });
        });
        // No key dispatch until both commits and a fresh authorization.
        match(sameAnchor(next, atomic(current).saved) && authorize() === undefined);
        granted = next;
      },
      retain(index, signature) {
        match(Buffer.isBuffer(signature) && signature.length === width);
        const copy = Buffer.from(signature);
        begun = atomic(() => {
          const { state, saved } = current();
          match(
            state?.pending &&
              granted &&
              sameAnchor(granted, saved) &&
              index === state.signatures.length,
          );
          return save(saved, { ...state, pending: false, signatures: [...state.signatures, copy] });
        });
        seen = begun;
        granted = undefined;
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
