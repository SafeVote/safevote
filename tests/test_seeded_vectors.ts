// Compare entire public records. Compression is outside the wire format.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fixedVectors } from "./sig/fixed-vectors.ts";

const cases = [
  ["chapter-four-amendments", "--definition-amend", "--chapter-four-refusals"],
  ["amended-drop-option", "--amended-drop-option"],
  ["chapter-four-preset", "--preset-definition", "good"],
  ["wire-unknown-handle", "--wire-history", "--unknown-handle"],
  ["vote-for-two", "--rule-combination", "4", "--vote-for-two"],
] as const;

assert.throws(() => fixedVectors(["--fresh-recording"]), /unsupported fixed vector/);
assert.throws(
  () => fixedVectors(["--preset-definition", "good", "extra"]),
  /unsupported fixed vector/,
);
for (const [name, ...args] of cases) {
  const saved = gunzipSync(readFileSync("tests/fixtures/" + name + ".txt.gz"));
  const actual = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--fixed-vectors", ...args],
    {
      maxBuffer: 8 << 20,
    },
  );
  assert(actual.equals(saved), name + " differs from the retained signed fields");
  console.log(name, actual.length, hash("sha256", actual));
}
