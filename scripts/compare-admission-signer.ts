// A stopped test signer contains public replies and request commitments.
// The names and public keys come from the independently approved opening.
import { hash } from "node:crypto";
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { admissionRequestDigest, admissionScope } from "../remote/format2/admission-signer.ts";
import {
  prepareCheckpointPorts,
  type CheckpointSigner,
} from "../remote/format2/checkpoint-ports.ts";
import { frame, operatorField, type Pins } from "../remote/format2/recording.ts";
import type { CustodyState } from "../remote/format2/reservation-custody.ts";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { readStoppedWitness } from "../remote/format2/witness-store.ts";

export type SignerComparison = "missing" | "different" | "matching" | "unresolved";

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("witness-signer-mismatch");
}

function sign(): never {
  throw Error("read-only");
}

/** Reconstruct the approved public roster with no signing capability. */
export async function publicCheckpointKeys(
  pins: Pins,
  opening: Buffer,
): Promise<{
  origin: string;
  name: string;
  intake: CheckpointSigner;
  witness: CheckpointSigner;
}> {
  const roster = await operatorField(
    pins,
    "checkpoint-roster",
    frame(opening),
    "roster",
    4 * 4 + 2 * (255 + 2049),
  );
  let at = 0;
  function field(limit: number) {
    const n = roster.readUInt32BE(at);
    at += 4;
    match(n && n <= limit && at + n <= roster.length);
    const bytes = roster.subarray(at, at + n);
    at += n;
    return bytes;
  }
  const name = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(field(255));
  const keys = {
    origin: name(),
    intake: { publicKey: field(2049), sign },
    name: name(),
    witness: { publicKey: field(2049), sign },
  };
  match(at === roster.length);
  return keys;
}

export async function compareAdmissionSigner(
  path: string,
  opening: Buffer,
  id: string,
  state: CustodyState,
  history: Buffer,
  text: Buffer,
): Promise<{ check: SignerComparison; assembled?: Buffer }> {
  const { signer, winner } = state;
  match(signer);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return { check: "missing" };
  const file = stoppedSQLite(path);
  match(info.nlink === 1 && !(info.mode & 0o077));
  const keys = await publicCheckpointKeys(state.pins, opening);
  const scope = admissionScope(id, state, hash("sha256", history), text, keys);
  const db = new DatabaseSync(file.uri, { readOnly: true });
  let saved;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
    saved = readStoppedWitness(db, scope, signer);
  } finally {
    db.close();
  }
  file.check();
  if (saved === undefined) return { check: "different" };
  if (!saved) return { check: "matching" }; // provisioned, no time or key operation
  const { signedAt, signatures } = saved;
  const plan = await prepareCheckpointPorts({
    mode: "test",
    origin: keys.origin,
    text,
    intake: { signer: keys.intake, signedAt },
    witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
  });
  if (saved.requestDigest !== admissionRequestDigest(scope, plan.digest))
    return { check: "different" };
  if (signatures.length === plan.length) {
    const note = await plan.finish(signatures);
    file.check();
    if (winner && !winner.note.equals(note)) return { check: "different" };
    return { check: "matching", assembled: note };
  }
  for (const [index, signature] of signatures.entries()) await plan.verify(index, signature);
  file.check();
  return { check: saved.pending ? "unresolved" : "matching" };
}
