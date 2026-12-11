// Compare a private, stopped recorder copy while the original primary is
// unavailable. Never open a recorder, request a signature or modify a fence.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { closeStages, type CloseStage } from "../remote/format2/close-custody.ts";
import type { CountSignerBinding } from "../remote/format2/count-signer.ts";
import type { FrozenEvidence } from "../remote/format2/frozen-evidence.ts";
import type { ReplayPrimary } from "../remote/format2/guarded-replay.ts";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { verifyPrimary } from "../remote/format2/primary-snapshot.ts";
import { checkRecording, checkReissue } from "../remote/format2/recording.ts";
import type { RetainedSnapshot } from "../remote/format2/recovery-snapshot.ts";
import { completed } from "../remote/format2/reservation-custody.ts";
import { inspectGuardedPrimary } from "../remote/format2/sqlite-replay.ts";
import { statement } from "../remote/sqlite.ts";

function match(value: unknown): asserts value {
  if (!value) throw Error("custody-mismatch");
}

export interface StoppedInput extends Pick<FrozenEvidence, "ledger" | "custody"> {
  prefix: string;
  opening: Buffer;
  binding: CountSignerBinding;
  source: string;
}

interface CandidateReader extends Omit<ReplayPrimary, "journal"> {
  pair(
    stage: CloseStage,
    request: Buffer,
    response: Buffer,
    index: number,
  ): Promise<boolean> | boolean;
  history(size: number, root: string, history: Buffer): Promise<boolean> | boolean;
  slot(position: number): Promise<Slot | undefined> | Slot | undefined;
}

interface Slot {
  payload: Uint8Array;
  credential: Uint8Array;
  note: Uint8Array | null;
}

// The caller keeps one immutable snapshot open for the entire comparison.
// Read just one stage and admission at a time even for a large history.
export async function compareCandidate(
  { prefix, opening, binding, custody, ledger }: StoppedInput,
  reader: CandidateReader,
): Promise<RetainedSnapshot> {
  const { pins } = binding;
  const { rows, id, reservationId, historyDigest } = reader;
  match(
    id === binding.closeId &&
      reservationId === binding.reservationId &&
      historyDigest === binding.historyDigest &&
      rows.slots.length === completed(custody) &&
      rows.stages.length === closeStages.indexOf("counts"),
  );

  for (const [i, stage] of closeStages.entries()) {
    if (stage === "counts") break;
    const saved = ledger[stage];
    match(
      saved?.acknowledged &&
        saved.response &&
        (await reader.pair(stage, saved.request, saved.response, i)),
    );
  }
  const candidate = await verifyPrimary(pins, opening, rows);
  match(candidate.frozen && !candidate.pending);
  let previous: Buffer | undefined;
  let expected = rows.first.size;
  // Compare every intermediate checkpoint, including its witness bytes.
  // A signature on the same root alone does not identify the saved note.
  const retained = await readRetainedSnapshot(
    prefix,
    pins,
    opening,
    async ({ size, root, history }) => {
      match(size === expected && (await reader.history(size, root, history)));
      expected++;
      if (previous) {
        const row = await reader.slot(size - 1);
        match(row?.note);
        const payload = Buffer.from(row.payload);
        const note = Buffer.from(row.note);
        const next = row.credential.length
          ? await checkReissue(pins, previous, payload, Buffer.from(row.credential), note)
          : await checkRecording(pins, previous, payload, note);
        match(next.position === size - 1 && next.root === root && next.history.equals(history));
        if (size === candidate.size) {
          const { winner } = custody;
          match(
            winner?.note.equals(note) &&
              winner.beforeDigest === createHash("sha256").update(previous).digest("hex"),
          );
        }
      }
      previous = history;
    },
  );
  match(
    retained.frozen &&
      retained.high === candidate.high &&
      retained.size === candidate.size &&
      retained.root === candidate.root &&
      retained.history.equals(candidate.history),
  );
  return retained;
}

export async function compareStoppedRecorder(
  uri: string,
  input: StoppedInput,
): Promise<RetainedSnapshot> {
  const db = new DatabaseSync(uri, { readOnly: true });
  try {
    const primary = inspectGuardedPrimary(db, input.binding.pins);
    const samePair = statement<{ valid: number }>(
      db,
      "SELECT stage=? AND request=? AND response=? AS valid FROM journal ORDER BY rowid LIMIT 1 OFFSET ?",
    );
    const same = db.prepare("SELECT 1 FROM history WHERE size=? AND root=? AND history=?");
    const slot = statement<Slot>(
      db,
      "SELECT payload, credential, note FROM slots WHERE position=?",
    );
    return await compareCandidate(input, {
      ...primary,
      pair: (stage, request, response, i) => samePair.get(stage, request, response, i)?.valid === 1,
      history: (size, root, history) => !!same.get(size, root, history),
      slot: (position) => slot.get(position),
    });
  } finally {
    db.close();
  }
}
