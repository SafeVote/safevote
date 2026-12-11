// Independent test count signer. A separate checkpoint commits to every byte
// of the local state. A crash between commits is an unresolved disagreement.
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FrozenSignerSnapshot } from "./frozen-signer.ts";
import { statement } from "../sqlite.ts";
import {
  copyCountSignerBinding,
  type CountSignerBinding,
  type CountSignerState,
  type CountSignerStore,
} from "./count-signer.ts";
import {
  digest,
  invalid,
  mismatch,
  privateFile,
  sameAnchor,
  signerSchema,
  type CountSignerCheckpoint,
  type SignerAnchor,
} from "./count-signer-checkpoint.ts";

export {
  openCountSignerCheckpoint,
  type CountSignerCheckpoint,
} from "./count-signer-checkpoint.ts";

const limit = 16 * 1024 * 1024;
const schema = `CREATE TABLE signer(
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL, binding TEXT NOT NULL,
  revision INTEGER NOT NULL, metadata TEXT NOT NULL, pairs BLOB NOT NULL
) STRICT`;

interface Row {
  identity: string;
  binding: string;
  revision: number;
  metadata: string;
  pairs: Uint8Array;
}

function writer(value: unknown): value is string {
  return typeof value === "string" && /^[a-z_][a-z0-9_]{0,62}$/.test(value);
}

function checkHeader(s: CountSignerState) {
  if (
    !writer(s.writer) ||
    (s.generation !== 0 && s.generation !== 1) ||
    !["active", "draining", "fenced"].includes(s.gate) ||
    !Array.isArray(s.slots) ||
    s.slots.length > 256
  )
    invalid();
}

// v1 had no observation field. Only an empty store can establish an empty
// floor. Keep nonempty v1 state inspectable and fenceable, never implicitly
// upgrade an ambiguous checkpoint or relabel an old request with a new key.
function fields(s: CountSignerState, legacy = false) {
  checkHeader(s);
  let total = 0;
  const pairs: Buffer[] = [];
  const ids = new Set<string>();
  const slots = s.slots.map(({ id, pair }, i) => {
    if (!digest(id) || ids.has(id)) invalid();
    ids.add(id);
    if (pair === null) {
      if (i !== s.slots.length - 1 || s.gate === "fenced") invalid();
      return [id, null];
    }
    if (!Buffer.isBuffer(pair) || pair.length < 10 || pair.length > limit - total) invalid();
    const n = pair.readUInt32BE(0);
    if (
      n < 1 ||
      n > 65535 ||
      n + 8 >= pair.length ||
      pair.readUInt32BE(4 + n) !== pair.length - n - 8
    )
      invalid();
    total += pair.length;
    pairs.push(pair);
    return [id, pair.length];
  });
  const ack = s.ack;
  if (ack === null) {
    if (s.slots.length) invalid();
  } else if (ack === "unknown") {
    if (!s.slots.length) invalid();
  } else if (
    !ack ||
    !digest(ack.request) ||
    !Number.isInteger(ack.count) ||
    ack.count < 0 ||
    ack.count > pairs.length ||
    ack.count < s.slots.length - 1 ||
    typeof ack.compacted !== "boolean" ||
    (ack.compacted && (!ack.count || ack.count !== s.slots.length))
  )
    invalid();
  const metadata: unknown[] = [s.writer, s.generation, s.gate, slots];
  if (!legacy && ack !== "unknown") metadata.push(ack && [ack.request, ack.count, ack.compacted]);
  return {
    metadata: JSON.stringify(metadata),
    pairs,
    total,
  };
}

function encode(s: CountSignerState) {
  const { metadata, pairs, total } = fields(s);
  return { metadata, pairs: Buffer.concat(pairs, total) };
}

function list(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function decode(row: Row): CountSignerState {
  let meta: unknown;
  try {
    meta = JSON.parse(row.metadata);
  } catch {
    return invalid();
  }
  if (!list(meta) || (meta.length !== 4 && meta.length !== 5)) invalid();
  const [name, generation, gate, slots]: unknown[] = meta;
  if (
    !writer(name) ||
    (generation !== 0 && generation !== 1) ||
    (gate !== "active" && gate !== "draining" && gate !== "fenced") ||
    !list(slots) ||
    slots.length > 256 ||
    !(row.pairs instanceof Uint8Array)
  )
    invalid();
  const legacy = meta.length === 4;
  const progress = meta[4];
  let ack: CountSignerState["ack"] = null;
  if (legacy) {
    if (slots.length) ack = "unknown";
  } else if (progress !== null) {
    if (!list(progress) || progress.length !== 3) invalid();
    const [request, count, compacted] = progress;
    if (!digest(request) || typeof count !== "number" || typeof compacted !== "boolean") invalid();
    ack = { request, count, compacted };
  }
  let offset = 0;
  const state: CountSignerState = {
    ack,
    writer: name,
    generation,
    gate,
    slots: slots.map((slot: unknown) => {
      if (!list(slot) || slot.length !== 2) invalid();
      const [id, len]: unknown[] = slot;
      if (!digest(id)) invalid();
      if (len === null) return { id, pair: null };
      if (
        typeof len !== "number" ||
        !Number.isSafeInteger(len) ||
        len < 10 ||
        len > row.pairs.length - offset
      )
        invalid();
      const pair = Buffer.from(row.pairs.subarray(offset, offset + len));
      offset += len;
      return { id, pair };
    }),
  };
  if (offset !== row.pairs.length || fields(state, legacy).metadata !== row.metadata) invalid();
  return state;
}

function anchor(row: Row): SignerAnchor {
  if (!digest(row.identity) || !Number.isSafeInteger(row.revision) || row.revision < 0) invalid();
  const hash = createHash("sha256")
    .update("SafeVote/count-signer/v1\0")
    .update(JSON.stringify([row.identity, row.binding, row.revision, row.metadata]))
    .update(row.pairs)
    .digest("hex");
  return { identity: row.identity, revision: row.revision, digest: hash };
}

/** Compute a checkpoint without writing it. Handoff decisions bind both
 * sides of a promotion using the same canonical bytes as the store. */
export function signerAnchor(
  identity: string,
  revision: number,
  binding: CountSignerBinding,
  state: CountSignerState,
): SignerAnchor {
  return anchor({
    identity,
    revision,
    binding: JSON.stringify(copyCountSignerBinding(binding)),
    ...encode(state),
  });
}

// Results are immutable even across a writer handoff. The signer policy
// authenticates each transition before asking storage to commit it.
function preserve(prior: CountSignerState, next: CountSignerState) {
  const before = prior.ack;
  const after = next.ack;
  if (before === "unknown" || after === "unknown") {
    if (
      before !== after ||
      prior.generation !== next.generation ||
      prior.slots.length !== next.slots.length ||
      prior.slots.some((slot, i) => (slot.pair === null) !== (next.slots[i]?.pair === null)) ||
      !(
        (prior.gate === "active" && next.gate === "draining") ||
        (prior.gate === "draining" && next.gate === "fenced")
      )
    )
      mismatch();
  } else if (before) {
    if (
      !after ||
      after.request !== before.request ||
      after.count < before.count ||
      after.count > before.count + 1 ||
      (before.compacted && !after.compacted) ||
      (after.compacted && after.count !== before.count)
    )
      mismatch();
  } else if (after && (after.count !== 0 || after.compacted)) mismatch();
  if (
    next.slots.length < prior.slots.length ||
    next.slots.length > prior.slots.length + 1 ||
    next.generation < prior.generation ||
    (next.generation === prior.generation && next.writer !== prior.writer)
  )
    mismatch();
  for (const [i, s] of prior.slots.entries()) {
    const slot = next.slots[i];
    if (!slot || slot.id !== s.id || (s.pair && (!slot.pair || !s.pair.equals(slot.pair))))
      mismatch();
  }
}

const application = 0x53564b53; // SVKS

function signerReader(db: DatabaseSync, context: string) {
  const all = db.prepare("SELECT count(*) AS n FROM signer");
  const row = statement<Row>(
    db,
    `SELECT identity,binding,revision,metadata,pairs FROM signer
  WHERE id=1 AND length(CAST(identity AS BLOB))=64 AND length(CAST(binding AS BLOB))<=1024
  AND instr(binding,char(0))=0 AND instr(metadata,char(0))=0
  AND length(CAST(metadata AS BLOB))<=32768 AND length(pairs)<=${limit}`,
  );
  function read() {
    const found = row.get();
    if (all.get()?.["n"] !== 1 || !found) invalid();
    if (found.binding !== context) mismatch();
    return found;
  }
  return read;
}

export function readStoppedSigner(
  db: DatabaseSync,
  binding: CountSignerBinding,
): FrozenSignerSnapshot {
  signerSchema(db, application, schema)();
  const trusted = copyCountSignerBinding(binding);
  const row = signerReader(db, JSON.stringify(trusted))();
  return { binding: trusted, anchor: anchor(row), state: decode(row) };
}

export function openCountSignerStore(
  path: string,
  checkpoint: CountSignerCheckpoint,
  binding: CountSignerBinding,
  initialWriter?: string,
): CountSignerStore & { close(): void } {
  const trusted = copyCountSignerBinding(binding);
  const context = JSON.stringify(trusted);
  if (initialWriter !== undefined && !writer(initialWriter)) invalid();
  const { db, atomic } = privateFile(path, initialWriter !== undefined, application, schema);
  try {
    const read = signerReader(db, context);
    const put = db.prepare("INSERT OR REPLACE INTO signer VALUES(1,?,?,?,?,?)");
    function save(prior: SignerAnchor | null, next: Row) {
      put.run(next.identity, next.binding, next.revision, next.metadata, next.pairs);
      const committed = anchor(next);
      if (!sameAnchor(anchor(read()), committed)) mismatch();
      // Advance the external compare-and-swap first. Only the subsequent
      // primary commit makes a complete change eligible for use.
      checkpoint.change(prior, committed);
      if (!sameAnchor(checkpoint.snapshot(), committed)) mismatch();
    }
    atomic(() => {
      if (initialWriter !== undefined) {
        if (checkpoint.snapshot() !== null) mismatch();
        save(null, {
          identity: randomBytes(32).toString("hex"),
          binding: context,
          revision: 0,
          ...encode({ writer: initialWriter, generation: 0, gate: "active", slots: [], ack: null }),
        });
      } else {
        const current = read();
        if (!sameAnchor(anchor(current), checkpoint.snapshot())) mismatch();
        decode(current);
      }
    });
    return {
      binding: trusted,
      atomic(work) {
        return atomic(() => {
          const current = read();
          const before = anchor(current);
          if (!sameAnchor(before, checkpoint.snapshot())) mismatch();
          let changed: Row | undefined;
          let active = true;
          try {
            const result = work(
              decode(current),
              (next) => {
                if (!active || changed) mismatch();
                const encoded = encode(next);
                preserve(decode(current), next);
                changed = { ...current, revision: current.revision + 1, ...encoded };
              },
              Object.freeze({ ...before }),
            );
            if (
              result &&
              (typeof result === "object" || typeof result === "function") &&
              "then" in result
            )
              invalid();
            if (changed) save(before, changed);
            else if (!sameAnchor(before, checkpoint.snapshot())) mismatch();
            return result;
          } finally {
            active = false;
          }
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
