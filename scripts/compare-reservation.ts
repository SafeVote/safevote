// Offline diagnosis only. A reservation checkpoint describes what its journal
// observed. It cannot establish that the signer file survived or is current.
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { witnessWinner } from "../remote/format2/custody-dispatch.ts";
import type { PendingCopy } from "../remote/format2/primary-snapshot.ts";
import type { PrimarySnapshot } from "../remote/format2/recovery-snapshot.ts";
import {
  checkRecording,
  checkReissue,
  propose,
  proposeReissue,
  type Pins,
} from "../remote/format2/recording.ts";
import { completed, sameWinner } from "../remote/format2/reservation-custody.ts";
import { readStoppedReservation } from "../remote/format2/sqlite-custody.ts";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { compareAdmissionSigner, type SignerComparison } from "./compare-admission-signer.ts";

const checkpoints = [
  "provisioned",
  "time-fixed",
  "intake-granted",
  "intake-saved",
  "witness-granted",
  "both-saved",
] as const;

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

function read(uri: string, id: string) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
    db.prepare("ATTACH DATABASE ? AS reservation").run(uri);
    return readStoppedReservation(db, id);
  } finally {
    db.close();
  }
}

export async function compareReservation(
  path: string,
  pins: Pins,
  primary: PrimarySnapshot,
  copy: PendingCopy,
  inspect?: { path: string; opening: Buffer },
  evidence?: { note: Buffer; history?: Buffer },
): Promise<{
  primary: "missing" | "different" | "exact";
  checkpoint: (typeof checkpoints)[number] | "none";
  winner: boolean;
  fenced: boolean;
  signer?: SignerComparison;
  witness?: "same" | "different" | "verified";
}> {
  const file = stoppedSQLite(path);
  const info = lstatSync(file.file);
  match(info.nlink === 1 && !(info.mode & 0o077));
  const state = read(file.uri, copy.id);
  const { pending, winner, signer } = state;
  const { size, root, history } = primary;
  match(
    pending &&
      state.freeze === "open" &&
      !primary.frozen &&
      state.writer === copy.writer &&
      !state.retired.length &&
      state.pins.definition === pins.definition &&
      state.pins.election === pins.election &&
      state.head.size === size &&
      state.head.root === root &&
      completed(state) === size - copy.openingSize &&
      primary.pending === !!copy.slot,
  );
  // Check the independent journal's request, even when the primary has
  // lost or substituted its slot. Never submit the journal to the primary.
  const { payload, credential, position } = pending;
  const witness = evidence?.note;
  async function verifyNote(note: Buffer, packet?: Buffer) {
    const next = credential.length
      ? await checkReissue(pins, history, payload, credential, note)
      : await checkRecording(pins, history, payload, note);
    match(next.position === position && (!packet || next.history.equals(packet)));
    return witnessWinner(primary, note, {
      size: position + 1,
      root: next.root,
      history: next.history,
    });
  }
  const sameNote = witness && winner?.note.equals(witness);
  if (winner)
    match(
      sameWinner(winner, await verifyNote(winner.note, sameNote ? evidence?.history : undefined)),
    );
  let result: Awaited<ReturnType<typeof compareAdmissionSigner>> | undefined;
  if (!winner || inspect) {
    const proposal = credential.length
      ? await proposeReissue(pins, history, payload, credential)
      : await propose(pins, history, payload);
    match(proposal.position === position && proposal.root === root);
    if (inspect)
      result = await compareAdmissionSigner(
        inspect.path,
        inspect.opening,
        copy.id,
        state,
        history,
        proposal.checkpoint,
      );
  }
  // A fresh signature can attest the same exact extension. Verify the
  // external packet independently unless the identical winner already passed.
  const local = winner?.note ?? result?.assembled;
  if (witness && !sameNote) await verifyNote(witness, evidence?.history);
  const { slot } = copy;
  const checkpoint = signer ? checkpoints[signer.revision] : "none";
  match(checkpoint);
  file.check();
  return {
    primary: !slot
      ? "missing"
      : slot.position === position &&
          payload.equals(slot.payload) &&
          credential.equals(slot.credential)
        ? "exact"
        : "different",
    checkpoint,
    winner: !!winner,
    fenced: state.fenced,
    ...(result && { signer: result.check }),
    ...(witness && { witness: !local ? "verified" : local.equals(witness) ? "same" : "different" }),
  };
}
