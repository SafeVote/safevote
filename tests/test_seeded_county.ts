// Hash every public file emitted by the 65-ballot detached county fixture.
// The report test checks the 15 verification steps independently from these pins.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pins: Record<string, string> = {
  "code.hex": "b87a1b60120e4e95c00a1a69b51638ebd0d5db14b36faa09c6c6d50ee11bd21d",
  "events.json": "f2d867a816bd9e03d69d93eb28de35bfe949ec09e54c18251ef8199ff62cc87c",
  "export.bin": "fc42cf3b1ccdf5ff648cf28c0e0ae58756210b81e8f7c815c34d3c99e8457c27",
  "guardian-0.factors": "4562f00cb5390f1c053613e4d1ca394470524ca3e9a9c16c9a0db8cfc82dd3a0",
  "guardian-1.factors": "8c57e8a4b27c91e23aa5f6898edcbf91f66592b6b1ab36471f67d7aea933ab29",
  "history.svt": "cf67bf3f859fcb4223b2cdb403271b387781bf03586c99fbbad01b1f9c67f256",
  "pin.hex": "492efa09ee8dae7fd23de85620e69f7f19fdec8fd32c1ea93aaad7cb27f96e53",
  "rows.bin": "76ce07ee4bf48e3f203891d2f054dfb98e2a44b223828afc5b1da3ced20ae406",
  "stage-0.outputs": "de070575fc2448c83293cc9d467da7416d61e92570766ec83eb7bf8fe67935a4",
  "stage-0.proof": "df1c92d9de315d457bd133b454e6cb11c7ae5d7c1d6e86e80ed8e9efad16b895",
  "stage-1.outputs": "715f37dee386705eaed6acfb8eed7d7665d9d79c30bc1fbae920b0b16c7d5ce4",
  "stage-1.proof": "93d1864ab00e4937032a35569ec666e0972e059c06f9a5405c5eb8fb42715acb",
  "trackers.bin": "763eb4d1690d6bfc4263b6790758b092bb3e919ca6680d1c263267bfba118954",
};

const args = process.argv.slice(2);
assert(args.length <= 1, "Usage: node tests/test_seeded_county.ts [generated-directory]");
const existing = args[0];
const dir = existing ?? mkdtempSync(join(tmpdir(), "safevote-seeded-county-"));
try {
  if (existing === undefined)
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--fixed-vectors", "--county-files", "65", dir],
      {
        stdio: "inherit",
      },
    );
  assert.deepEqual(readdirSync(dir).toSorted(), Object.keys(pins).toSorted(), "county file set");
  for (const [name, expected] of Object.entries(pins))
    assert.equal(hash("sha256", readFileSync(join(dir, name))), expected, name);
  execFileSync(process.execPath, ["tests/test_county_files.ts", dir, "--report-only", "65"], {
    stdio: "inherit",
  });
  console.log(
    `Fixed-seed county election matched all ${Object.keys(pins).length} SHA-256 file pins.`,
  );
} finally {
  if (existing === undefined) rmSync(dir, { recursive: true, force: true });
}
