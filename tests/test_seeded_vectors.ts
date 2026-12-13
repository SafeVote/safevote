// Compare entire public records. Compression is outside the wire format.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fixedVectors, signedViews } from "./sig/fixed-vectors.ts";
import { generateSignedPair } from "./test_chapter_two.ts";
import { generateApproval } from "./wire-proofs.ts";

function compare(name: string, actual: Buffer) {
  const raw = readFileSync("tests/fixtures/" + name);
  const saved = name.endsWith(".gz") ? gunzipSync(raw, { maxOutputLength: 8 << 20 }) : raw;
  assert(actual.equals(saved), name + " differs from the retained signed fields");
  console.log(name, actual.length, hash("sha256", actual));
}

function regenerate(script: string, ...args: string[]) {
  return execFileSync(process.execPath, ["tests/" + script + ".ts", "--fixed-vectors", ...args], {
    maxBuffer: 8 << 20,
  });
}

assert.throws(() => fixedVectors(["--fresh-recording"]), /unsupported fixed vector/);
assert.throws(
  () => fixedVectors(["--preset-definition", "good", "extra"]),
  /unsupported fixed vector/,
);
for (const [name, ...args] of signedViews) compare(name, regenerate("generate-views", ...args));
compare("ceremony-five.txt", regenerate("generate-ceremony", "--ceremony-five"));
compare("check-report.txt", regenerate("check-report-vectors"));
compare("wire-approval-proofs.bin", generateApproval());
compare(
  "chapter-two-resigned.bin.gz",
  gunzipSync(await generateSignedPair(), { maxOutputLength: 4 << 20 }),
);
compare("results-export.bin", regenerate("generate-wire-export"));
