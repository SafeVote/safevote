// Independently signed checkpoints of the same test election. The middle
// checkpoint has a ready guardian, and the last also has a canvass report.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parse } from "./helpers.ts";
import { openingFixture } from "./opening-fixture.ts";

const f = openingFixture();
const pin = f.pin.toString("hex");
const code = f.code.toString("hex");
const args = ["test", pin, code];
function run(input: Buffer, refusal?: string, pins = args) {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-opening", ...pins],
    input,
    4096,
  );
  if (result.error) throw result.error;
  const text = result.stdout.toString();
  assert.equal(result.status, refusal ? 1 : 0, result.stderr.toString() + text);
  assert.match(text, /^[^\r\n]+\n$/);
  if (refusal) assert.equal(text, "refuse " + refusal + "\n");
  return text;
}

assert.deepEqual(parse(run(f.empty)), {
  root: f.emptyRoot,
  size: 7,
  guardians: [],
  threshold: 2,
  quorum: false,
  zeroReports: [],
});
assert.deepEqual(parse(run(f.partial)), {
  root: f.partialRoot,
  size: 8,
  guardians: [1],
  threshold: 2,
  quorum: false,
  zeroReports: [],
});
assert.deepEqual(parse(run(f.full)), {
  root: f.fullRoot,
  size: 10,
  guardians: [1, 2],
  threshold: 2,
  quorum: true,
  zeroReports: [{ position: 8, size: 8 }],
});
run(f.missing, "row.missing");
run(f.extra, "encoding.shape");
run(f.swapped, "row.body-digest");
run(f.wrongNote, "log.root");
run(f.full, "definition.invalid", ["live", pin, code]);
run(f.full, "row.body-digest", ["test", code, code]);
run(f.full, "lock.code", ["test", pin, pin]);

// Each maximum is permitted as a length. The fixture is shorter, so lying
// about the length at that boundary fails separately from exceeding it.
const limit = 16 * 1024 * 1024;
const body = 12 + f.admissions.length;
for (const [offset, max] of [
  [4, 128],
  [8, limit],
  [body, 1 << 20],
] as const) {
  const changed = Buffer.from(f.full);
  changed.writeUInt32BE(max, offset);
  run(changed, "invalid-wire");
  changed.writeUInt32BE(max + 1, offset);
  run(changed, "limits.exceeded");
}
run(f.admissions, "invalid-wire");
run(f.full.subarray(0, -1), "invalid-wire");
run(Buffer.concat([f.full, Buffer.of(0)]), "invalid-wire");
run(Buffer.alloc(limit), "invalid-wire");
run(Buffer.alloc(limit + 1), "limits.exceeded");
execFileSync(process.execPath, ["tests/generate-views.ts", "--opening-signatures"], {
  stdio: "inherit",
});
console.log("Verified witnessed opening reports before readiness, below threshold and at quorum.");
