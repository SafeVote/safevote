// Synthetic off-log replies. The supplied election code selects the signing transcript.
import type { Context } from "./curve-row-context.ts";
import type { Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function intake(c: Context): void {
  const subject = sha(Buffer.from("synthetic intake subject"));
  function add(kind: "received" | "refusal", fields: Value[]): void {
    const message = Buffer.concat([Buffer.from("sv2/id\0"), cbor([c.code, kind, 1n, fields])]);
    const signature = c.intake.sign(message, Buffer.from("sv2/mldsa65-p384/" + kind)).sig;
    c.add(kind, subject, cbor([...fields, signature]));
  }
  add("received", [subject, 100n, 125n]);
  add("refusal", [subject, "intake.closed", "window", ["voting closed"], 126n]);
}
