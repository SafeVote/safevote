// Independent ceremony-commit row vectors for both registered group encodings.
import type { Context } from "./curve-row-context.ts";
import { signedCommit } from "./curve-rows-ceremony.ts";

export function guardianCommit(c: Context): void {
  for (const damaged of [false, true]) {
    const row = signedCommit(c.curve, c.hd, 1n, [3n, 5n], c.guardian, damaged);
    c.add(damaged ? "ceremony-commit-damaged-proof" : "ceremony-commit", row.entry, row.body);
  }
}
