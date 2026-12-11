// One durable result per close stage. The supervisor provisions a distinct
// signer and checkpoint for each stage, including when two roles share a key.
import { createHash, randomBytes } from "node:crypto";
import { statement } from "../sqlite.ts";
import {
  prepareCanvassClose,
  prepareEnrolledCanvassClose,
  prepareEnrolledVotingClose,
  prepareVotingClose,
  proposeClose,
  type SignedRow,
} from "./close.ts";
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
import {
  checkWinnerHistory,
  copyCustody,
  guardFreeze,
  sameCustody,
} from "./reservation-custody.ts";
import type { SQLiteCustody } from "./sqlite-custody.ts";

export interface CloseSignerScope {
  authority: Pick<SQLiteCustody, "id" | "snapshot" | "closeBinding">;
  ledger: Pick<Ledger, "id" | "reservationId" | "snapshot">;
  writer: string;
  pins: Pins;
  frozen: Head & { history: Buffer };
  mode: Mode;
  keyDigest: string;
}

export interface CloseSigner {
  readonly sign: (statement: Buffer) => Promise<SignedRow>;
  close(): void;
}

type Stage = "voting" | "canvass";
function match(stage: Stage, ok: unknown): asserts ok {
  if (!ok) throw Error(stage + "-signer-mismatch");
}
function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
function packed(row: SignedRow) {
  return Buffer.concat([frame(row.entry, 65535), frame(row.body, 1048576)]);
}

interface Row {
  identity: string;
  revision: number;
  entry: Uint8Array | null;
  body: Uint8Array | null;
}

// The checkpoint commits to the provisioned scope, signer instance, phase
// and exact row. If only one commit survives, neither copy can repair the other.
function openSlot(
  stage: Stage,
  path: string,
  checkpoint: CountSignerCheckpoint,
  scope: string,
  create: boolean,
) {
  // Preserve the original voting file's schema and checkpoint encoding.
  const table = stage === "voting" ? "voting" : "canvass";
  const application = stage === "voting" ? 0x53565653 : 0x53564353; // SVVS / SVCS
  const schema = `CREATE TABLE ${table}(
  id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 2),
  entry BLOB, body BLOB
) STRICT`;
  const { db, atomic } = privateFile(path, create, application, schema);
  try {
    const get = statement<Row>(
      db,
      `SELECT identity,revision,entry,body FROM ${table}
       WHERE id=1 AND (SELECT count(*) FROM ${table})=1 AND length(CAST(identity AS BLOB))=64
         AND ((revision IN (0,1) AND entry IS NULL AND body IS NULL)
           OR (revision=2 AND length(entry) BETWEEN 1 AND 65535 AND length(body) BETWEEN 1 AND 1048576))`,
    );
    function read() {
      const row = get.get();
      match(stage, row && digest(row.identity));
      const { identity, revision, entry, body } = row;
      const result = entry && body ? { entry: Buffer.from(entry), body: Buffer.from(body) } : null;
      const anchor = {
        identity,
        revision,
        digest: createHash("sha256")
          .update(`SafeVote/${stage}-signer/v1\0`)
          .update(JSON.stringify([identity, revision, scope]))
          .update(result ? packed(result) : Buffer.alloc(0))
          .digest("hex"),
      };
      return { anchor, result };
    }
    function current() {
      const saved = read();
      match(stage, sameAnchor(saved.anchor, checkpoint.snapshot()));
      return saved;
    }
    function save(prior: SignerAnchor | null, identity: string, result: SignedRow | null) {
      const revision = prior ? prior.revision + 1 : 0;
      db.prepare(`INSERT OR REPLACE INTO ${table} VALUES(1,?,?,?,?)`).run(
        identity,
        revision,
        result?.entry ?? null,
        result?.body ?? null,
      );
      const saved = read();
      match(stage, saved.anchor.identity === identity && saved.anchor.revision === revision);
      if (result) match(stage, saved.result && packed(saved.result).equals(packed(result)));
      checkpoint.change(prior, saved.anchor);
      match(stage, sameAnchor(saved.anchor, checkpoint.snapshot()));
    }
    if (create) atomic(() => save(null, randomBytes(32).toString("hex"), null));
    return {
      inspect: () => atomic(current),
      grant(authorize: () => void) {
        return atomic(() => {
          const { anchor, result } = current();
          authorize();
          if (anchor.revision === 1) throw Error(stage + "-signer-unresolved");
          if (!result) save(anchor, anchor.identity, null);
          return result;
        });
      },
      retain(result: SignedRow) {
        atomic(() => {
          const { anchor } = current();
          match(stage, anchor.revision === 1);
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

// The canvass statement depends on the exact winning voting row. Verify
// that predecessor against the frozen log in Lean, and keep its request and
// response pinned across every subsequent read of the close ledger.
async function predecessor(
  ledger: CloseSignerScope["ledger"],
  pins: Pins,
  history: Buffer,
  context: Buffer,
) {
  const { voting } = copyClose(ledger.snapshot());
  match("canvass", voting?.acknowledged && voting.response);
  const { request, response } = voting;
  const message = await prepareVotingClose(pins, history);
  match(
    "canvass",
    request.equals(Buffer.concat([context, frame(Buffer.from("voting")), frame(message)])),
  );
  match("canvass", response.length >= 10);
  const end = 4 + response.readUInt32BE(0);
  match("canvass", end + 4 < response.length);
  const row = { entry: response.subarray(4, end), body: response.subarray(end + 4) };
  match("canvass", packed(row).equals(response));
  return { request, response, row };
}

export async function openCloseSigner(
  stage: Stage,
  path: string,
  checkpoint: CountSignerCheckpoint,
  scope: CloseSignerScope,
  key: Operators[Stage],
  create = false,
): Promise<CloseSigner> {
  const bound = await bindCloseSigner(stage, scope);
  return bound.open(path, checkpoint, key, create);
}

interface BoundCloseSigner {
  readonly scopeDigest: string;
  check(use: "provision" | "publish" | "admit"): void;
  open(
    path: string,
    checkpoint: CountSignerCheckpoint,
    key: Operators[Stage],
    create: boolean,
  ): CloseSigner;
}

/** Complete the same Lean and custody checks before a custodian reserves
 * this scope or a signer touches its local files. The binding includes the
 * exact acknowledged voting row for a canvass signer. */
export async function bindCloseSigner(
  stage: Stage,
  scope: CloseSignerScope,
): Promise<BoundCloseSigner> {
  if (stage !== "voting" && stage !== "canvass") throw Error("unexpected-role");
  const { authority, ledger, writer, mode, keyDigest } = scope;
  const { definition, election } = scope.pins;
  const pins = { definition, election };
  const { size, root } = scope.frozen;
  const head = { size, root };
  const reservation = authority.id;
  const close = ledger.id;
  match(stage, digest(reservation) && digest(close) && digest(keyDigest));
  const generation = copyCustody(authority.snapshot());
  guardFreeze(generation, pins, writer, head, "frozen");
  const context = closeContext(pins, head, mode);
  const frozen = frame(scope.frozen.history);
  const history = frozen.subarray(4);
  const historyDigest = hash(history);
  checkWinnerHistory(generation, historyDigest);
  const checked = await verifyHead(pins, history);
  match(stage, checked.size === size && checked.root === root);
  const prior = stage === "canvass" ? await predecessor(ledger, pins, history, context) : undefined;
  const message = prior
    ? await prepareEnrolledCanvassClose(pins, history, prior.row, keyDigest)
    : await prepareEnrolledVotingClose(pins, history, keyDigest);
  const verify = (row: SignedRow) =>
    prior ? proposeClose(pins, history, prior.row, row) : prepareCanvassClose(pins, history, row);
  const freeze = Buffer.concat([context, frame(Buffer.from("freeze")), frozen]);
  const request = Buffer.concat([context, frame(Buffer.from(stage)), frame(message)]);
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
    ...(prior ? [hash(prior.request), hash(prior.response)] : []),
  ]);

  function current() {
    const state = copyClose(ledger.snapshot());
    const own = state[stage];
    const pin = authority.closeBinding();
    match(stage, pin?.acknowledged);
    const bound = pin.binding;
    match(
      stage,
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
        (!prior ||
          (state.voting?.acknowledged &&
            state.voting.request.equals(prior.request) &&
            state.voting.response?.equals(prior.response))) &&
        (!own || own.request.equals(request)) &&
        sameCustody(generation, authority.snapshot()),
    );
    return state;
  }
  function authorize() {
    guardCloseSigning(current(), generation, request, stage);
  }
  current();
  return {
    scopeDigest: hash(
      Buffer.from(JSON.stringify(["SafeVote/close-provisioning/v1", stage, binding])),
    ),
    check(use) {
      if (use === "admit") return authorize();
      const state = current();
      if (use === "provision") match(stage, !state[stage]);
      else match(stage, use === "publish");
    },
    open(path, checkpoint, key, create) {
      match(stage, typeof key === "function");
      const initial = current();
      if (create) match(stage, !initial[stage] && checkpoint.snapshot() === null);
      const slot = openSlot(stage, path, checkpoint, binding, create);
      try {
        const { anchor, result } = slot.inspect();
        const own = current()[stage];
        if (anchor.revision > 0) match(stage, own);
        if (own?.response) match(stage, result && own.response.equals(packed(result)));
        return {
          async sign(input) {
            match(stage, Buffer.isBuffer(input) && input.equals(message));
            let row: SignedRow | null = slot.grant(authorize);
            if (!row) {
              // The pending operation is durable before touching the key. A
              // crash or invalid response leaves an unresolved operation.
              match(stage, slot.inspect().anchor.revision === 1);
              authorize();
              const candidate = await key(Buffer.from(message));
              const entry = frame(candidate.entry, 65535).subarray(4);
              const body = frame(candidate.body, 1048576).subarray(4);
              row = { entry, body };
              await verify(row);
              // A fence can withhold a verified reply but must not erase it.
              slot.retain(row);
            } else {
              await verify(row);
            }
            const saved = slot.inspect();
            match(stage, saved.result && packed(saved.result).equals(packed(row)));
            authorize();
            return saved.result;
          },
          close: slot.close,
        };
      } catch (error) {
        slot.close();
        throw error;
      }
    },
  };
}
