import type { Context } from "./curve-row-context.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function check(c: Context): void {
  const name = "check-report";
  const subject = sha(Buffer.from("county check-report draft tracker"));
  const statement = [subject, [], "draft-mismatch", 1800000010n];
  const message = Buffer.concat([Buffer.from("sv2/id\0"), cbor([c.code, name, 1n, statement])]);
  const signed = c.intake.sign(message, Buffer.from("sv2/mldsa65-p384/check-report"));
  c.row(name, false, statement, [subject, "draft-mismatch"], [...statement, signed.sig]);
}
