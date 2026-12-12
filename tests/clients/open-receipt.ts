// Stage the same signed SVU1 queries and fixed replies for every host driver.
// The caller supplies a disposable private directory.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openReceiptCases } from "../open-receipt-fixture.ts";

const directory = process.argv[2];
assert(directory);
for (const { id, pin, code, input, reply } of openReceiptCases()) {
  assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  const folder = join(directory, id);
  mkdirSync(folder, { mode: 0o700 });
  for (const [name, value] of Object.entries({
    definition: Buffer.from(pin, "hex"),
    election: Buffer.from(code, "hex"),
    evidence: input,
    reply: Buffer.from(reply),
  }))
    writeFileSync(join(folder, name + ".bin"), value, { mode: 0o600, flag: "wx" });
}
