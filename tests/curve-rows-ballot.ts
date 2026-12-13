// The same synthetic voter signs in both suite contexts. Only its public
// credential, encrypted contest part and signed rows enter the fixture.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { Context } from "./curve-row-context.ts";
import { curveRowPart } from "./curve-rows-part.ts";
import type { Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { fixtureKey } from "./sig/composite.ts";

const voter = fixtureKey();
function preimage(label: string, fields: Value[]): Buffer {
  return Buffer.concat([Buffer.from("sv2/" + label + "\0"), cbor(fields)]);
}

export function voterEvidence(): { handle: Buffer; credential: Buffer } {
  const handle = sha(Buffer.from("canvass fixture handle"));
  const credential = cbor(["voter-hybrid", voter.pk, []]);
  return { handle, credential };
}

export function ballot(c: Context): Buffer {
  const { handle, credential } = voterEvidence();
  const style = "west";
  const voterTag = ["public", handle];
  const id = sha(credential);
  const hb = sha(preimage("ballot", [c.code, voterTag, id, 1n, style]));
  const part = c.curve
    ? curveRowPart(hb)
    : Buffer.from(
        execFileSync(
          "lake",
          [
            "env",
            "lean",
            "--run",
            "tests/ViewParts.lean",
            "--curve-row-integer",
            hb.toString("hex"),
          ],
          { encoding: "utf8" },
        ).trim(),
        "hex",
      );
  assert(part.length > 0);
  c.add("ballot-evidence", credential, part);

  const fields = [voterTag, id, 0n, 1n, style, [["city", sha(part)]]];
  const signing = preimage("id", [c.code, "ballot-header", 1n, fields]);
  const sig = voter.sign(signing, Buffer.from("sv2/mldsa65-p384/ballot-header")).sig;
  c.row("ballot-header", true, fields, [handle, id, 0n, 1n], [...fields, sig]);

  const tracker = sha(signing);
  const oath = [handle, tracker, sha(Buffer.from("synthetic affidavit commitment")), 15n];
  const proof = voter.sign(
    preimage("id", [c.code, "affidavit-commit", 1n, oath]),
    Buffer.from("sv2/mldsa65-p384/affidavit-commit"),
  ).sig;
  c.row("affidavit-commit", false, oath, [handle, tracker], [...oath, proof]);
  return part;
}
