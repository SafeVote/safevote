// One synthetic voting-close key. The supervisor supplies the enrolled key
// identity and an independent checkpoint for this signer, never the recorder.
import { createHash, randomBytes } from "node:crypto";
import { statement } from "../sqlite.ts";
import { prepareCanvassClose, prepareEnrolledVotingClose, type SignedRow } from "./close.ts";
import { copyClose, guardCloseSigning } from "./close-custody.ts";
import type { Ledger } from "./close-dispatch.ts";
import {
  digest,
  privateFile,
  sameAnchor,
  type CountSignerCheckpoint,
  type SignerAnchor,
} from "./count-signer-checkpoint.ts";
import { closeContext, type Mode } from "./finalize.ts";
import type { Operators } from "./operator.ts";
import { frame, verifyHead, type Head, type Pins } from "./recording.ts";
import { copyCustody, guardFreeze, sameCustody } from "./reservation-custody.ts";
import type { SQLiteCustody } from "./sqlite-custody.ts";

export interface VotingSignerScope {
  authority: Pick<SQLiteCustody, "id" | "snapshot" | "closeBinding">;
  ledger: Pick<Ledger, "id" | "reservationId" | "snapshot">;
  writer: string;
  pins: Pins;
  frozen: Head & { history: Buffer };
  mode: Mode;
  keyDigest: string;
}

export interface VotingSigner {
  readonly sign: (statement: Buffer) => Promise<SignedRow>;
  close(): void;
}

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("voting-signer-mismatch");
}
function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
function packed(row: SignedRow) {
  return Buffer.concat([frame(row.entry, 65535), frame(row.body, 1048576)]);
}

const schema = `CREATE TABLE voting(
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 2),
  entry BLOB, body BLOB
) STRICT`;

interface Row {
  identity: string;
  revision: number;
  entry: Uint8Array | null;
  body: Uint8Array | null;
}

// The checkpoint commits to the provisioned scope, signer instance, phase
// and exact row. If only one commit survives, neither copy can repair the other.
function openSlot(path: string, checkpoint: CountSignerCheckpoint, scope: string, create: boolean) {
  const { db, atomic } = privateFile(path, create, 0x53565653, schema); // SVVS
  try {
    const get = statement<Row>(
      db,
      `SELECT identity,revision,entry,body FROM voting
       WHERE id=1 AND (SELECT count(*) FROM voting)=1 AND length(CAST(identity AS BLOB))=64
         AND ((revision IN (0,1) AND entry IS NULL AND body IS NULL)
           OR (revision=2 AND length(entry) BETWEEN 1 AND 65535 AND length(body) BETWEEN 1 AND 1048576))`,
    );
    function read() {
      const row = get.get();
      match(row && digest(row.identity));
      const { identity, revision, entry, body } = row;
      const result = entry && body ? { entry: Buffer.from(entry), body: Buffer.from(body) } : null;
      const anchor = {
        identity,
        revision,
        digest: createHash("sha256")
          .update("SafeVote/voting-signer/v1\0")
          .update(JSON.stringify([identity, revision, scope]))
          .update(result ? packed(result) : Buffer.alloc(0))
          .digest("hex"),
      };
      return { anchor, result };
    }
    function current() {
      const saved = read();
      match(sameAnchor(saved.anchor, checkpoint.snapshot()));
      return saved;
    }
    function save(prior: SignerAnchor | null, identity: string, result: SignedRow | null) {
      const revision = prior ? prior.revision + 1 : 0;
      db.prepare("INSERT OR REPLACE INTO voting VALUES(1,?,?,?,?)").run(
        identity,
        revision,
        result?.entry ?? null,
        result?.body ?? null,
      );
      const saved = read();
      match(saved.anchor.identity === identity && saved.anchor.revision === revision);
      if (result) match(saved.result && packed(saved.result).equals(packed(result)));
      checkpoint.change(prior, saved.anchor);
      match(sameAnchor(saved.anchor, checkpoint.snapshot()));
    }
    if (create) atomic(() => save(null, randomBytes(32).toString("hex"), null));
    return {
      inspect: () => atomic(current),
      grant(authorize: () => void) {
        return atomic(() => {
          const { anchor, result } = current();
          authorize();
          if (anchor.revision === 1) throw Error("voting-signer-unresolved");
          if (!result) save(anchor, anchor.identity, null);
          return result;
        });
      },
      retain(result: SignedRow) {
        atomic(() => {
          const { anchor } = current();
          match(anchor.revision === 1);
          save(anchor, anchor.identity, result);
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function openVotingSigner(
  path: string,
  checkpoint: CountSignerCheckpoint,
  scope: VotingSignerScope,
  key: Operators["voting"],
  create = false,
): Promise<VotingSigner> {
  const { authority, ledger, writer, mode, keyDigest } = scope;
  const { definition, election } = scope.pins;
  const pins = { definition, election };
  const { size, root } = scope.frozen;
  const head = { size, root };
  const reservation = authority.id;
  const close = ledger.id;
  match(digest(reservation) && digest(close) && digest(keyDigest) && typeof key === "function");
  const generation = copyCustody(authority.snapshot());
  guardFreeze(generation, pins, writer, head, "frozen");
  const context = closeContext(pins, head, mode);
  const frozen = frame(scope.frozen.history);
  const history = frozen.subarray(4);
  const historyDigest = hash(history);
  const checked = await verifyHead(pins, history);
  match(checked.size === size && checked.root === root);
  const message = await prepareEnrolledVotingClose(pins, history, keyDigest);
  const freeze = Buffer.concat([context, frame(Buffer.from("freeze")), frozen]);
  const request = Buffer.concat([context, frame(Buffer.from("voting")), frame(message)]);
  const binding = JSON.stringify([
    reservation,
    close,
    writer,
    generation.serial,
    generation.retired,
    definition,
    election,
    size,
    root,
    historyDigest,
    mode,
    keyDigest,
    hash(request),
  ]);

  function current() {
    const state = copyClose(ledger.snapshot());
    const pin = authority.closeBinding();
    match(pin?.acknowledged);
    const bound = pin.binding;
    match(
      authority.id === reservation &&
        ledger.reservationId === reservation &&
        ledger.id === close &&
        bound.id === close &&
        bound.reservationId === reservation &&
        bound.historyDigest === historyDigest &&
        bound.pins.definition === definition &&
        bound.pins.election === election &&
        bound.head.size === size &&
        bound.head.root === root &&
        state.pins.definition === definition &&
        state.pins.election === election &&
        state.writer === writer &&
        state.head.size === size &&
        state.head.root === root &&
        (!state.freeze || state.freeze.request.equals(freeze)) &&
        (!state.voting || state.voting.request.equals(request)) &&
        sameCustody(generation, authority.snapshot()),
    );
    return state;
  }
  function authorize() {
    guardCloseSigning(current(), generation, request, "voting");
  }
  const initial = current();
  if (create) match(!initial.voting && checkpoint.snapshot() === null);
  const slot = openSlot(path, checkpoint, binding, create);
  try {
    const { anchor, result } = slot.inspect();
    const { voting } = current();
    if (anchor.revision > 0) match(voting);
    if (voting?.response) match(result && voting.response.equals(packed(result)));
    return {
      async sign(input) {
        match(Buffer.isBuffer(input) && input.equals(message));
        let row: SignedRow | null = slot.grant(authorize);
        if (!row) {
          // The pending operation is durable before touching the key. A
          // crash or invalid response leaves an unresolved operation.
          match(slot.inspect().anchor.revision === 1);
          authorize();
          const candidate = await key(Buffer.from(message));
          const entry = frame(candidate.entry, 65535).subarray(4);
          const body = frame(candidate.body, 1048576).subarray(4);
          row = { entry, body };
          await prepareCanvassClose(pins, history, row);
          // A fence can withhold a verified reply but must not erase it.
          slot.retain(row);
        } else {
          await prepareCanvassClose(pins, history, row);
        }
        const saved = slot.inspect();
        match(saved.result && packed(saved.result).equals(packed(row)));
        authorize();
        return saved.result;
      },
      close: slot.close,
    };
  } catch (error) {
    slot.close();
    throw error;
  }
}
