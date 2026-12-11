// The supervised rehearsal has two keys for each note. Keep their operations
// separate so a saved intake signature survives loss of the witness reply.
import { hash } from "node:crypto";
import {
  prepareCheckpointPorts,
  type CheckpointSigner,
  type PreparedCheckpointPorts,
} from "./checkpoint-ports.ts";
import { checkClose, proposeClose, proposeCount, type SignedRow } from "./close.ts";
import {
  closeStages,
  copyClose,
  guardCloseSigning,
  sameClose,
  type CloseState,
} from "./close-custody.ts";
import type { CloseSignerScope } from "./close-signer.ts";
import type { CountSignerCheckpoint } from "./count-signer-checkpoint.ts";
import { closeContext, pairAt } from "./finalize.ts";
import { frame, operatorField, verifyHead, type Pins } from "./recording.ts";
import {
  checkWinnerHistory,
  copyCustody,
  guardFreeze,
  sameCustody,
} from "./reservation-custody.ts";
import type { CheckpointKeys } from "./setup.ts";
import { openWitnessStore, type WitnessStore } from "./witness-store.ts";

export type WitnessStage = "close-witness" | "count-witness";
export interface WitnessSigner {
  readonly sign: (text: Buffer) => Promise<Buffer>;
  close(): void;
}

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("witness-signer-mismatch");
}
function digest(data: Buffer | string) {
  return hash("sha256", data);
}

function capture(key: CheckpointSigner): CheckpointSigner {
  return { publicKey: frame(key.publicKey, 2049).subarray(4), sign: key.sign.bind(key) };
}

export function captureCheckpointKeys(keys: CheckpointKeys): CheckpointKeys {
  const { origin, name, intake, witness } = keys;
  match(
    typeof origin === "string" &&
      origin.length <= 255 &&
      typeof name === "string" &&
      name.length <= 255,
  );
  return {
    origin,
    name,
    intake: capture(intake),
    witness: capture(witness),
    now: keys.now.bind(keys),
  };
}

async function checkRoster(pins: Pins, frozen: Buffer, keys: CheckpointKeys) {
  const { origin, name, intake, witness } = keys;
  const roster = Buffer.concat([
    frame(Buffer.from(origin), 255),
    frame(intake.publicKey, 2049),
    frame(Buffer.from(name), 255),
    frame(witness.publicKey, 2049),
  ]);
  const enrolled = await operatorField(
    pins,
    "checkpoint-roster",
    frozen,
    "roster",
    4 * 4 + 2 * (255 + 2049),
  );
  match(enrolled.equals(roster));
  return enrolled;
}

// Reject a misconfigured roster at poll startup, before provisioning any
// journal. The signer also checks its own copy of the frozen election.
export async function checkedCheckpointKeys(
  pins: Pins,
  history: Buffer,
  keys: CheckpointKeys,
): Promise<CheckpointKeys> {
  const captured = captureCheckpointKeys(keys);
  await checkRoster(pins, frame(history), captured);
  return captured;
}

/** Sign one fixed sequence for a checkpoint or enrollment. The caller
 * binds all prepared messages and times into the request before the first
 * grant. A durable grant without a verified reply stops the entire round.
 * Only the supervised two-key path supports the separate reply handoff. */
export async function signWitnessRound<Result>(
  store: WitnessStore,
  plan: Omit<PreparedCheckpointPorts, "finish"> & {
    finish(signatures: readonly Uint8Array[]): Promise<Result>;
  },
  requestDigest: string,
  signedAt: number,
  authorize: () => void,
  beforeWitnessSave?: (intake: Uint8Array, witness: Uint8Array) => Promise<void>,
): Promise<Result> {
  match(plan.length === store.slots && (!beforeWitnessSave || plan.length === 2));
  match(authorize() === undefined);
  const round = store.begin(requestDigest, signedAt);
  match(round.requestDigest === requestDigest && round.signedAt === signedAt);
  if (round.pending) throw Error("witness-signer-unresolved");
  const signatures = [...round.signatures];
  for (const [index, signature] of signatures.entries()) await plan.verify(index, signature);
  for (let index = signatures.length; index < plan.length; index++) {
    // The store calls authorize synchronously before committing the grant
    // and again after reading it back, immediately before key dispatch.
    store.grant(index, authorize);
    const signature = await plan.sign(index);
    await plan.verify(index, signature);
    if (index === 1 && beforeWitnessSave) {
      // A failed handoff leaves the existing grant unresolved. Neither
      // public copy is shared with the buffers retained by this signer.
      const intake = signatures[0];
      match(intake);
      await beforeWitnessSave(new Uint8Array(intake), new Uint8Array(signature));
    }
    // A fence blocks release. The separate close journal can still save
    // the verified reply. Admission needs the writer's authorization to
    // advance its checkpoint, so the grant can remain unresolved.
    store.retain(index, signature);
    signatures.push(signature);
  }
  const result = await plan.finish(signatures);
  const retained = store.snapshot();
  match(
    retained &&
      !retained.pending &&
      retained.requestDigest === requestDigest &&
      retained.signedAt === signedAt &&
      retained.signatures.length === plan.length &&
      signatures.every((s, i) => retained.signatures[i]?.equals(s)),
  );
  match(authorize() === undefined);
  return result;
}

// Reconstruct the exact preceding signed rows, then ask Lean for the only
// checkpoint text these acknowledged entries can authorize.
async function proposed(stage: WitnessStage, pins: Pins, history: Buffer, state: CloseState) {
  function single(role: "voting" | "canvass") {
    const bytes = state[role]?.response;
    match(bytes);
    const row = pairAt(bytes, 0, 1048576);
    match(row.next === bytes.length);
    return row;
  }
  const voting = single("voting");
  const canvass = single("canvass");
  if (stage === "close-witness") return proposeClose(pins, history, voting, canvass);
  const note = state["close-witness"]?.response;
  const bytes = state.counts?.response;
  match(note && bytes);
  const closed = await checkClose(pins, history, voting, canvass, note);
  const rows: SignedRow[] = [];
  for (let offset = 0; offset < bytes.length;) {
    match(rows.length < 256);
    const row = pairAt(bytes, offset, 16 * 1024 * 1024);
    rows.push(row);
    offset = row.next;
  }
  return proposeCount(pins, closed, rows);
}

type Scope = Omit<CloseSignerScope, "keyDigest" | "mode"> & { keys: CheckpointKeys };
export async function openWitnessSigner(
  stage: WitnessStage,
  path: string,
  checkpoint: CountSignerCheckpoint,
  scope: Scope,
  create = false,
): Promise<WitnessSigner> {
  match(stage === "close-witness" || stage === "count-witness");
  const { authority, ledger, writer } = scope;
  const pins = { definition: scope.pins.definition, election: scope.pins.election };
  const { size, root } = scope.frozen;
  const head = { size, root };
  const reservation = authority.id;
  const book = ledger.id;
  const generation = copyCustody(authority.snapshot());
  guardFreeze(generation, pins, writer, head, "frozen");
  const context = closeContext(pins, head, "rehearsal");
  const frozen = frame(scope.frozen.history);
  const history = frozen.subarray(4);
  const historyDigest = digest(history);
  checkWinnerHistory(generation, historyDigest);
  const keys = captureCheckpointKeys(scope.keys);
  const { origin, name, intake, witness } = keys;
  const checked = await verifyHead(pins, history);
  match(checked.size === size && checked.root === root);
  const enrolled = await checkRoster(pins, frozen, keys);
  const binding = digest(
    JSON.stringify([
      "SafeVote/witness-scope/v1",
      stage,
      reservation,
      book,
      writer,
      generation.serial,
      generation.retired,
      digest(context),
      historyDigest,
      digest(enrolled),
    ]),
  );
  const freeze = Buffer.concat([context, frame(Buffer.from("freeze")), frozen]);
  function current() {
    const state = copyClose(ledger.snapshot());
    const pin = authority.closeBinding();
    match(pin?.acknowledged);
    const bound = pin.binding;
    match(
      authority.id === reservation &&
        ledger.id === book &&
        ledger.reservationId === reservation &&
        bound.id === book &&
        bound.reservationId === reservation &&
        bound.historyDigest === historyDigest &&
        bound.pins.definition === pins.definition &&
        bound.pins.election === pins.election &&
        bound.head.size === size &&
        bound.head.root === root &&
        state.writer === writer &&
        state.pins.definition === pins.definition &&
        state.pins.election === pins.election &&
        state.head.size === size &&
        state.head.root === root &&
        state.freeze?.acknowledged &&
        state.freeze.request.equals(freeze) &&
        sameCustody(generation, authority.snapshot()),
    );
    return state;
  }
  const initial = current();
  if (create) match(!initial[stage]);
  const store = openWitnessStore(path, checkpoint, binding, create);

  async function prepare(state: CloseState, signedAt: number, input?: Buffer) {
    const slot = state[stage];
    match(slot);
    const prior = [];
    for (const role of closeStages) {
      if (role === stage) break;
      const row = state[role];
      match(row?.acknowledged && row.response);
      prior.push([role, digest(row.request), digest(row.response)]);
    }
    const text = await proposed(stage, pins, history, state);
    if (input) match(text.equals(input));
    const request = Buffer.concat([context, frame(Buffer.from(stage)), frame(text, 318)]);
    match(slot.request.equals(request));
    const plan = await prepareCheckpointPorts({
      mode: "test",
      origin,
      text,
      intake: { signer: intake, signedAt },
      witnesses: [{ signer: witness, name, signedAt }],
    });
    const requestDigest = digest(JSON.stringify([binding, prior, digest(request), plan.digest]));
    return { plan, requestDigest, request };
  }

  try {
    // A restart never provisions a missing grant or repairs a journal from
    // another copy. Check retained signatures even if the ledger has moved on.
    const saved = store.snapshot();
    const response = initial[stage]?.response;
    if (saved) {
      const { plan, requestDigest } = await prepare(initial, saved.signedAt);
      match(saved.requestDigest === requestDigest);
      if (response) match((await plan.finish(saved.signatures)).equals(response));
      else for (const [i, signature] of saved.signatures.entries()) await plan.verify(i, signature);
    } else match(!response);
    match(sameClose(initial, current()));
    return {
      async sign(input) {
        const text = frame(input, 318).subarray(4);
        const state = current();
        const existing = store.snapshot();
        const signedAt = existing?.signedAt ?? keys.now();
        const { plan, requestDigest, request } = await prepare(state, signedAt, text);
        function authorize() {
          const active = current();
          match(sameClose(active, state));
          guardCloseSigning(active, generation, request, stage);
        }
        return signWitnessRound(store, plan, requestDigest, signedAt, authorize);
      },
      close: () => store.close(),
    };
  } catch (error) {
    store.close();
    throw error;
  }
}
