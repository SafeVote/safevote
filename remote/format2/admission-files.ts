// A stopped recorder can have completed signer files below the witnessed
// head. A file at a later position is independent evidence of more work.
// Absence alone cannot establish that the journal is current.
import { readdirSync } from "node:fs";
import { join } from "node:path";

export function admissionSignerPath(folder: string, position: number): string {
  return join(folder, "admission-" + position + "-signer.sqlite");
}

export function requireNoLaterSigner(folder: string, nextPosition: number): void {
  for (const name of readdirSync(folder)) {
    const position = /^admission-([0-9]+)-signer\.sqlite(?:-.*)?$/i.exec(name)?.[1];
    if (position && Number(position) >= nextPosition) throw Error("witness-signer-mismatch");
  }
}
