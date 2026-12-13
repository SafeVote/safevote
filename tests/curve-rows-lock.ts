// Both record keys sign the same lock under the suite-specific definition context.
import type { Context } from "./curve-row-context.ts";
import { cbor } from "./results-export-fixture.ts";

export function lock(c: Context): void {
  const statement = [c.pin, c.rollHead, c.code];
  const message = Buffer.concat([Buffer.from("sv2/id\0"), cbor([c.hd, "lock", 1n, statement])]);
  const domain = Buffer.from("sv2/mldsa65-p384-slh192s/lock");
  const signatures = [
    c.issuerRecord.sign(message, domain).sig,
    c.reviewerRecord.sign(message, domain).sig,
  ];
  c.row("lock", true, statement, [c.code], [...statement, signatures]);
}
