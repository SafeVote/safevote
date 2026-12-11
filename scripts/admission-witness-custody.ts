// A private rehearsal of a separate holder for one already approved public
// checkpoint. No signing port, voter submission, journal or recovery access.
import { randomUUID } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { AdmissionWitnessCustody } from "../remote/format2/admission-signer.ts";
import { prepareCheckpointPorts } from "../remote/format2/checkpoint-ports.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { publicCheckpointKeys } from "./compare-admission-signer.ts";
import { readBoundedFile } from "./read-bounded-file.ts";

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("witness-custody-mismatch");
}

function directory(path: string) {
  const info = lstatSync(path);
  match(info.isDirectory() && info.uid === process.getuid?.() && !(info.mode & 0o077));
  return info;
}

// Publish one complete record without replacing or following an existing
// name. Retrying the identical public reply cannot replace another reply.
function publisher(folder: string) {
  const prior = directory(folder);
  const root = realpathSync(folder);
  const target = join(root, "admission.note");
  function current() {
    const info = directory(root);
    match(info.dev === prior.dev && info.ino === prior.ino);
  }
  return (note: Buffer) => {
    current();
    const temporary = join(root, "." + randomUUID() + ".tmp");
    const fd = openSync(temporary, "wx", 0o600);
    try {
      try {
        fchmodSync(fd, 0o600);
        writeFileSync(fd, note);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      try {
        linkSync(temporary, target);
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      }
    } finally {
      unlinkSync(temporary);
    }
    const file = lstatSync(target);
    match(
      file.isFile() && file.uid === process.getuid?.() && file.nlink === 1 && !(file.mode & 0o077),
    );
    match(readBoundedFile(target, 1024 * 1024).equals(note));
    const dir = openSync(root, "r");
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
    current();
  };
}

/** The holder receives its own approved checkpoint text and signing second.
 * The delivery port accepts only the two public replies. Lean authenticates
 * the roster under both pins and verifies the signatures at that exact time. */
export async function prepareAdmissionCustody(
  folder: string,
  pins: Pins,
  opening: Buffer,
  checkpoint: Uint8Array,
  signedAt: number,
): Promise<AdmissionWitnessCustody> {
  const publish = publisher(folder);
  const text = frame(checkpoint, 318).subarray(4);
  const { origin, name, intake, witness } = await publicCheckpointKeys(pins, opening);
  const plan = await prepareCheckpointPorts({
    mode: "test",
    origin,
    text,
    intake: { signer: intake, signedAt },
    witnesses: [{ signer: witness, name, signedAt }],
  });
  return Object.freeze({
    checkpointDigest: plan.digest,
    async retain(first: Uint8Array, second: Uint8Array) {
      publish(await plan.finish([first, second]));
    },
  });
}
