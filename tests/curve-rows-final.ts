// One guardian's final statement with synthetic predecessor identifiers.
import type { Context } from "./curve-row-context.ts";
import { guardianRecord, signedFinal } from "./curve-rows-ceremony.ts";
import { sha } from "./results-export-fixture.ts";

export function guardianFinal(c: Context): void {
  const commits = ["commit 1", "commit 2"].map((label) => sha(Buffer.from(label)));
  const shares = ["share 1 to 2", "share 2 to 1"].map((label) => sha(Buffer.from(label)));
  const row = signedFinal(
    c.hd,
    1n,
    guardianRecord(c.hd, commits, shares),
    c.share,
    c.joint,
    c.guardianRecord,
  );
  c.add("ceremony-final", row.entry, row.body);
}
