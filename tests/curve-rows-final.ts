// One guardian's final statement with synthetic predecessor identifiers.
import type { Context } from "./curve-row-context.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function guardianFinal(c: Context): void {
  const commits = ["commit 1", "commit 2"].map((label) => sha(Buffer.from(label)));
  const shares = ["share 1 to 2", "share 2 to 1"].map((label) => sha(Buffer.from(label)));
  const record = sha(
    Buffer.concat([Buffer.from("sv2/guardian-record\0"), cbor([c.hd, commits, shares])]),
  );
  const statement = [1n, record, c.share, c.joint];
  const message = Buffer.concat([
    Buffer.from("sv2/id\0"),
    cbor([c.hd, "ceremony-final", 1n, statement]),
  ]);
  const signature = c.guardianRecord.sign(
    message,
    Buffer.from("sv2/mldsa65-p384-slh192s/ceremony-final"),
  ).sig;
  c.row("ceremony-final", true, statement, [1n], [...statement, signature]);
}
