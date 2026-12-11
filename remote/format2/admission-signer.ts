// Supervised admission only. The supervisor has already matched the two
// public keys and names to the authenticated opening with checkedCheckpointKeys.
import { hash } from "node:crypto";
import { lstatSync } from "node:fs";
import { admissionSignerPath, requireNoLaterSigner } from "./admission-files.ts";
import { prepareCheckpointPorts } from "./checkpoint-ports.ts";
import type { Witness } from "./coordinator.ts";
import { sameAnchor, type CountSignerCheckpoint } from "./count-signer-checkpoint.ts";
import { checkCustodyId, witnessWinner, scopedAdmissionWitness } from "./custody-dispatch.ts";
import type { PrefixStore } from "./prefix.ts";
import {
  checkReserved,
  proposeReserved,
  frame,
  prepareProposal,
  type Pins,
  type PreparedProposal,
} from "./recording.ts";
import {
  advanceCustody,
  checkWinnerHistory,
  copyCustody,
  guardCandidate,
  guardSigning,
  sameCustody,
  sameWinner,
  type CustodyState,
} from "./reservation-custody.ts";
import type { CheckpointKeys } from "./setup.ts";
import type { SQLiteCustody } from "./sqlite-custody.ts";
import { captureCheckpointKeys, signWitnessRound } from "./witness-signer.ts";
import { openWitnessStore } from "./witness-store.ts";

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("witness-signer-mismatch");
}

function digest(bytes: Uint8Array | string) {
  return hash("sha256", bytes);
}

/** Scope of the original pending grant. A subsequent fence advances the
 * serial once and leaves the signer checkpoint unchanged. */
export function admissionScope(
  id: string,
  expected: CustodyState,
  beforeDigest: string,
  text: Buffer,
  keys: {
    origin: string;
    name: string;
    intake: { publicKey: Uint8Array };
    witness: { publicKey: Uint8Array };
  },
): string {
  const { head, pins, writer, pending } = expected;
  match(pending);
  const { position, payload, credential } = pending;
  const { origin, name, intake, witness } = keys;
  return digest(
    JSON.stringify([
      "SafeVote/admission-signer/v1",
      id,
      writer,
      expected.serial - Number(expected.fenced),
      expected.retired,
      pins.definition,
      pins.election,
      head.size,
      head.root,
      beforeDigest,
      position,
      digest(payload),
      digest(credential),
      digest(text),
      origin,
      digest(intake.publicKey),
      name,
      digest(witness.publicKey),
    ]),
  );
}

export function admissionRequestDigest(scope: string, planDigest: string): string {
  return digest(JSON.stringify([scope, planDigest]));
}

/** Optional evidence sink for one independently approved test checkpoint.
 * It can withhold a receipt for the public replies, never issue a grant. */
export interface AdmissionWitnessCustody {
  readonly checkpointDigest: string;
  retain(intake: Uint8Array, witness: Uint8Array): Promise<void>;
}

function admission(
  folder: string,
  trusted: Pins,
  writer: string,
  authority: SQLiteCustody,
  prefix: PrefixStore,
  keys: CheckpointKeys,
  custody?: AdmissionWitnessCustody,
) {
  const checkpointDigest = custody?.checkpointDigest;
  const retain = custody?.retain.bind(custody);
  const pins = { ...trusted };
  const captured = captureCheckpointKeys(keys);
  const { origin, name, intake, witness } = captured;
  const id = authority.id;
  const binding = { writer, authority };
  function snapshot() {
    checkCustodyId(id, binding);
    const state = copyCustody(authority.snapshot());
    checkCustodyId(id, binding);
    return state;
  }

  // No input means a startup inspection. Never create a file, sample
  // the clock or grant a key during that inspection.
  return async (input?: Buffer, prepared?: PreparedProposal) => {
    let expected = snapshot();
    const reservation = expected.pending;
    if (!input) {
      requireNoLaterSigner(folder, expected.head.size + Number(!!reservation));
      if (!reservation) return undefined;
    }
    match(reservation);
    const { position, payload, credential } = reservation;
    const { head } = expected;
    guardCandidate(expected, pins, writer, head, reservation);
    if (input) guardSigning(expected, pins, writer, head, reservation);
    const path = admissionSignerPath(folder, position);
    const confirm = prefix.confirmOpen?.bind(prefix);
    const before = await prefix.state();
    match(confirm && !before.frozen && before.size === head.size && before.root === head.root);
    const history = frame(before.history).subarray(4);
    const beforeDigest = digest(history);
    checkWinnerHistory(expected, beforeDigest);
    // Compare the entire state, including the current signer checkpoint.
    // Only our own independently committed CAS may advance this attempt.
    const current = () => {
      confirm({ ...head, history });
      const state = snapshot();
      if (!sameCustody(expected, state)) throw Error("custody-mismatch");
      return state;
    };
    // A second writer can advance the clock on a refused freeze while a
    // key or verifier is in flight. Refresh the authenticated SQLite view
    // outside the signer transaction. Every CAS still confirms the original
    // open history and exact authority synchronously on both sides.
    async function refreshed<T>(operation: Promise<T>) {
      const value = await operation;
      await prefix.state();
      current();
      return value;
    }

    const authorize = () => guardSigning(current(), pins, writer, head, reservation);
    const checkpoint: CountSignerCheckpoint = {
      snapshot: () => current().signer,
      change(prior, next) {
        const state = current();
        match(sameAnchor(state.signer, prior));
        const action = { kind: "checkpoint", reservation, next } as const;
        const after = advanceCustody(state, action);
        match(sameCustody(authority.change(state, action), after));
        expected = after;
        current();
      },
    };

    // A prepared child has only seen the public prefix. Supply the signer's
    // own pins, exact retained history and current reservation. Recheck the
    // authority synchronously at the send, and again after verification.
    if (prepared) match(input && !credential.length);
    const proposal = await refreshed(
      prepared
        ? prepared.propose(pins, history, payload, () => {
            authorize();
          })
        : proposeReserved(pins, history, payload, credential),
    );
    const text = proposal.checkpoint;
    match(proposal.position === position && proposal.root === head.root);
    if (input) match(input.equals(text));

    const scope = admissionScope(id, expected, beforeDigest, text, captured);
    const create = current().signer === null;
    match(!!lstatSync(path, { throwIfNoEntry: false }) === !create);
    if (create) {
      match(!expected.winner);
      if (!input) return undefined;
    }
    const store = openWitnessStore(path, checkpoint, scope, create);
    try {
      const saved = store.snapshot();
      if (!input && !saved) {
        match(!expected.winner);
        return undefined;
      }
      const signedAt = saved?.signedAt ?? captured.now();
      const plan = await refreshed(
        prepareCheckpointPorts({
          mode: "test",
          origin,
          text,
          intake: { signer: intake, signedAt },
          witnesses: [{ signer: witness, name, signedAt }],
        }),
      );
      const requestDigest = admissionRequestDigest(scope, plan.digest);
      if (input) {
        if (custody) match(checkpointDigest === plan.digest);
        return await signWitnessRound(
          store,
          {
            ...plan,
            verify: (index, signature) => refreshed(plan.verify(index, signature)),
            finish: (signatures) => refreshed(plan.finish(signatures)),
          },
          requestDigest,
          signedAt,
          authorize,
          retain ? (first, second) => refreshed(retain(first, second)) : undefined,
        );
      }

      match(saved && saved.requestDigest === requestDigest);
      if (saved.signatures.length === plan.length) {
        const note = await plan.finish(saved.signatures);
        if (expected.winner) {
          match(expected.winner.note.equals(note));
          const result = await checkReserved(
            pins,
            history,
            payload,
            credential,
            note,
            false,
            prefix.activeInstallation?.(),
          );
          match(
            result.position === position &&
              sameWinner(
                expected.winner,
                witnessWinner({ ...head, history }, note, {
                  size: position + 1,
                  root: result.root,
                  history: result.history,
                }),
              ),
          );
        }
      } else {
        match(!expected.winner);
        for (const [index, signature] of saved.signatures.entries())
          await plan.verify(index, signature);
      }
      await prefix.state();
      store.snapshot();
      if (saved.pending) throw Error("witness-signer-unresolved");
      return undefined;
    } finally {
      store.close();
    }
  };
}

export function createAdmissionSigner(
  folder: string,
  pins: Pins,
  writer: string,
  authority: SQLiteCustody,
  prefix: PrefixStore,
  keys: CheckpointKeys,
  custody?: AdmissionWitnessCustody,
): Witness {
  const trusted = { ...pins };
  const sign = admission(folder, trusted, writer, authority, prefix, keys, custody);
  function witness(prepared?: PreparedProposal): Witness {
    return async (text) => {
      const note = await sign(frame(text, 318).subarray(4), prepared);
      match(note);
      return note;
    };
  }
  return scopedAdmissionWitness(
    Object.assign(witness(), {
      prepareBallot(history: Buffer) {
        const prepared = prepareProposal(trusted, history);
        return {
          ready: prepared.ready,
          active: prepared.active,
          witness: witness(prepared),
          close: () => prepared.close(),
        };
      },
    }),
    { writer, authority },
    prefix,
  );
}

export async function checkAdmissionSigner(
  folder: string,
  pins: Pins,
  writer: string,
  authority: SQLiteCustody,
  prefix: PrefixStore,
  keys: CheckpointKeys,
): Promise<void> {
  await admission(folder, pins, writer, authority, prefix, keys)();
}
