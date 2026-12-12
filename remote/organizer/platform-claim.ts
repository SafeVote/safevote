// Private, offline registrar rehearsal. A restored copy of the entire journal
// needs an independently retained custody checkpoint before it can be trusted.
import { digest, privateFile } from "../format2/count-signer-checkpoint.ts";
import { statement } from "../sqlite.ts";

export interface PlatformHead {
  readonly root: string;
  readonly size: number;
}

export interface PlatformClaim {
  readonly election: string;
  readonly handle: string;
  readonly oldId: string;
  readonly nonce: string;
  readonly head: PlatformHead;
  readonly input: Uint8Array;
}

interface PlatformClaims {
  /** Operator-only. Authenticate the next head and its extension from previous
   * before calling. The transaction pins the exact previous observation. */
  advanceHead(election: string, previous: PlatformHead | null, next: PlatformHead): void;
  /** The callback checks the exact request in Lean and applies the operator's
   * authorization, including effect and reason. It must bind every index to
   * that request and return its decision without invoking a signer. */
  reserve(
    request: PlatformClaim,
    authorizeAndVerify: (request: PlatformClaim) => Uint8Array,
  ): Uint8Array;
  close(): void;
}

const maxDecision = 64 * 1024;
const maxInput = 16 * 1024 * 1024 + maxDecision;

// A head row uses empty handle and oldId. Every claim uses two digests.
// Both row types share one strictly checked privateFile schema.
const schema = `CREATE TABLE registrar(
  election TEXT NOT NULL CHECK(length(election)=64),
  handle TEXT NOT NULL, oldId TEXT NOT NULL, nonce TEXT UNIQUE,
  root TEXT NOT NULL CHECK(length(root)=64), size INTEGER NOT NULL CHECK(size>=0),
  input BLOB, decision BLOB,
  PRIMARY KEY(election,handle,oldId),
  CHECK((handle='' AND oldId='' AND nonce IS NULL AND input IS NULL AND decision IS NULL)
    OR (length(handle)=64 AND length(oldId)=64 AND nonce IS NOT NULL AND length(nonce)=64
      AND input IS NOT NULL AND length(input) BETWEEN 1 AND ${maxInput}
      AND decision IS NOT NULL AND length(decision) BETWEEN 1 AND ${maxDecision}))
) STRICT`;

function refuse(): never {
  throw Error("platform-claim.unavailable");
}

function validHead(h: PlatformHead): boolean {
  return !!h && digest(h.root) && Number.isSafeInteger(h.size) && h.size >= 0;
}

function same(a: PlatformHead, b: PlatformHead): boolean {
  return a.root === b.root && a.size === b.size;
}

function bounded(bytes: Uint8Array, limit: number): boolean {
  return bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= limit;
}

function copy(request: PlatformClaim): PlatformClaim {
  const { election, handle, oldId, nonce, head, input } = request;
  return { election, handle, oldId, nonce, head: { ...head }, input: Buffer.from(input) };
}

interface Saved extends PlatformHead {
  readonly nonce: string;
  readonly input: Uint8Array;
  readonly decision: Uint8Array;
}

export function openPlatformClaims(path: string, create = false): PlatformClaims {
  const { db, atomic } = privateFile(path, create, 0x53565750, schema); // SVWP
  const head = statement<PlatformHead>(
    db,
    "SELECT root,size FROM registrar WHERE election=? AND handle='' AND oldId=''",
  );
  const initial = db.prepare(
    "INSERT INTO registrar(election,handle,oldId,root,size) VALUES(?,'','',?,?)",
  );
  const advance = db.prepare(
    "UPDATE registrar SET root=?,size=? WHERE election=? AND handle='' AND oldId='' AND root=? AND size=?",
  );
  const saved = statement<Saved>(
    db,
    "SELECT nonce,root,size,input,decision FROM registrar WHERE election=? AND handle=? AND oldId=?",
  );
  const spent = db.prepare("SELECT 1 FROM registrar WHERE nonce=?");
  const insert = db.prepare(
    "INSERT INTO registrar(election,handle,oldId,nonce,root,size,input,decision) VALUES(?,?,?,?,?,?,?,?)",
  );
  return {
    advanceHead(election, previous, next) {
      if (!digest(election) || !validHead(next) || (previous !== null && !validHead(previous)))
        refuse();
      atomic(() => {
        const current = head.get(election);
        if (previous === null) {
          if (current) refuse();
          initial.run(election, next.root, next.size);
        } else {
          if (
            !current ||
            !same(current, previous) ||
            next.size <= current.size ||
            next.root === current.root
          )
            refuse();
          if (
            advance.run(next.root, next.size, election, previous.root, previous.size).changes !== 1
          )
            refuse();
        }
      });
    },
    reserve(request, authorizeAndVerify) {
      if (!bounded(request.input, maxInput)) refuse();
      const claimed = copy(request);
      const { election, handle, oldId, nonce, head: at, input } = claimed;
      if (![election, handle, oldId, nonce].every(digest) || !validHead(at)) refuse();
      return atomic(() => {
        const current = head.get(election);
        if (!current || !same(current, at)) refuse();
        const prior = saved.get(election, handle, oldId);
        if (prior) {
          if (prior.nonce !== nonce || !same(prior, at) || !Buffer.from(input).equals(prior.input))
            refuse();
          return Buffer.from(prior.decision);
        }
        if (spent.get(nonce)) refuse();
        const approved = authorizeAndVerify(copy(claimed));
        if (!bounded(approved, maxDecision)) refuse();
        const decision = Buffer.from(approved);
        insert.run(election, handle, oldId, nonce, at.root, at.size, input, decision);
        return decision;
      });
    },
    close: () => db.close(),
  };
}
