// Compare the independent fixture producers to the Lean encoders used in the proofs.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { closedAmendedFixture } from "./closed-amended-fixture.ts";
import { openingFixture } from "./opening-fixture.ts";

const dir = mkdtempSync(join(tmpdir(), "report-readback-"));
try {
  const opening = openingFixture();
  const close = closedAmendedFixture();
  const tally = amendedTallyFixture();
  const examples = [
    [opening.empty, opening.pin, opening.code],
    [opening.partial, opening.pin, opening.code],
    [opening.full, opening.pin, opening.code],
    [close.valid, Buffer.from(close.pin, "hex"), Buffer.from(close.election, "hex")],
    [tally.valid, Buffer.from(tally.pin, "hex"), Buffer.from(tally.election, "hex")],
  ] as const;
  const paths = examples.map(([packet, pin, code], i) => {
    const path = join(dir, String(i));
    writeFileSync(path, Buffer.concat([pin, code, packet]));
    return path;
  });
  execFileSync(process.env["LAKE"] ?? "lake", ["exe", "test-report-readback", ...paths], {
    stdio: "inherit",
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
